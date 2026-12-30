import type {
  InstanceRow,
  MemberConfigRow,
  MemberOnboardingCleanupAction,
  MemberOnboardingCleanupReason,
  MemberOnboardingStateRow,
  MemberRow,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis, getSupabase } from "../env.js";
import * as sidecarClient from "../clients/sidecar.js";
import {
  buildOnboardingCleanupPatch,
  patchMemberOnboardingState,
} from "./member-onboarding-state.js";
import { destroyInstance, stopInstance } from "./lifecycle.js";

const STALE_PROVISIONING_MS = 20 * 60 * 1000;
const IDLE_BEFORE_TELEGRAM_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLEANUP_LOCK_TTL_SEC = 50 * 60;

type CleanupDecision =
  | {
      action: MemberOnboardingCleanupAction;
      reason: MemberOnboardingCleanupReason;
      llmComplete: boolean;
    }
  | null;

type CleanupInstanceRow = Pick<
  InstanceRow,
  | "id"
  | "member_id"
  | "fly_app_name"
  | "fly_machine_id"
  | "sidecar_admin_token"
  | "status"
  | "created_at"
>;

type CleanupMemberRow = Pick<
  MemberRow,
  "id" | "telegram_user_id" | "telegram_bot_type"
>;

type CleanupConfigRow = Pick<
  MemberConfigRow,
  "llm_provider" | "llm_auth_mode" | "llm_model"
>;

export interface OnboardingCleanupSummary {
  destroyed: number;
  evaluated: number;
  skipped: number;
  stopped: number;
}

let cleanupSchedulerStarted = false;

function isReadyInstance(status: InstanceRow["status"]): boolean {
  return status === "running" || status === "stopped";
}

async function resolveCodexProtectedState(args: {
  config: CleanupConfigRow;
  instance: CleanupInstanceRow;
  onboardingState: MemberOnboardingStateRow | null;
}): Promise<boolean | null> {
  if (args.config.llm_auth_mode !== "codex_oauth") {
    return false;
  }

  if (args.onboardingState?.llm_completed_at) {
    return true;
  }

  if (args.instance.status !== "running") {
    return null;
  }

  try {
    if (!args.instance.fly_machine_id) return null;
    const status = await sidecarClient.getCodexOAuthStatus(
      args.instance.fly_machine_id,
      args.instance.sidecar_admin_token,
      args.instance.fly_app_name,
    );
    return status.connected;
  } catch {
    return null;
  }
}

export async function decideOnboardingCleanupAction(args: {
  instance: CleanupInstanceRow;
  member: CleanupMemberRow;
  config: CleanupConfigRow;
  onboardingState: MemberOnboardingStateRow | null;
  now: Date;
}): Promise<CleanupDecision> {
  const ageMs = Math.max(
    0,
    args.now.getTime() - Date.parse(args.instance.created_at),
  );

  if (
    (args.instance.status === "provisioning" || args.instance.status === "error") &&
    ageMs >= STALE_PROVISIONING_MS &&
    // A row that ever became ready is not failed-provisioning residue. An
    // `error` status here means a runtime fault on a previously healthy
    // workspace; destroying it caused INC-2026-05-19 and INC-2026-05-28.
    !args.onboardingState?.instance_ready_at
  ) {
    return {
      action: "destroyed",
      reason: "stale_provisioning",
      llmComplete: Boolean(args.onboardingState?.llm_completed_at),
    };
  }

  if (args.member.telegram_user_id !== null) {
    return null;
  }

  if (!isReadyInstance(args.instance.status) || ageMs < IDLE_BEFORE_TELEGRAM_MS) {
    return null;
  }

  if (args.config.llm_auth_mode !== "codex_oauth") {
    return {
      action: "destroyed",
      reason: "idle_before_telegram",
      // llm_api_key_enc was dropped in migration 00014. Use the durable
      // onboarding state flag as ground truth for completion.
      llmComplete: Boolean(args.onboardingState?.llm_completed_at),
    };
  }

  const codexProtected = await resolveCodexProtectedState({
    config: args.config,
    instance: args.instance,
    onboardingState: args.onboardingState,
  });

  if (codexProtected === null) {
    return null;
  }

  return {
    action: codexProtected ? "stopped" : "destroyed",
    reason: "idle_before_telegram",
    llmComplete: codexProtected,
  };
}

async function recordCleanupOutcome(args: {
  instance: CleanupInstanceRow;
  member: CleanupMemberRow;
  config: CleanupConfigRow;
  onboardingState: MemberOnboardingStateRow | null;
  decision: Exclude<CleanupDecision, null>;
  cleanedUpAt: string;
}): Promise<void> {
  const currentStep =
    !args.decision.llmComplete
      ? "llm"
      : args.member.telegram_user_id === null
        ? "telegram"
        : "workspace";

  await patchMemberOnboardingState(
    args.member.id,
    buildOnboardingCleanupPatch({
      existingState: args.onboardingState,
      llmProvider: args.config.llm_provider,
      llmAuthMode: args.config.llm_auth_mode,
      llmModel: args.config.llm_model,
      telegramMode: args.member.telegram_bot_type,
      telegramLinked: args.member.telegram_user_id !== null,
      llmComplete: args.decision.llmComplete,
      currentStep,
      cleanupAction: args.decision.action,
      cleanupReason: args.decision.reason,
      cleanedUpAt: args.cleanedUpAt,
      instanceCreatedAt: args.instance.created_at,
      workspaceReady: isReadyInstance(args.instance.status),
    }),
    args.onboardingState,
  );
}

export async function runOnboardingCleanupSweep(
  now: Date = new Date(),
): Promise<OnboardingCleanupSummary> {
  const redis = getRedis();
  const lock = await redis.set(
    REDIS_KEYS.onboardingCleanupLock,
    now.toISOString(),
    { nx: true, ex: CLEANUP_LOCK_TTL_SEC },
  );

  if (!lock) {
    return { destroyed: 0, evaluated: 0, skipped: 0, stopped: 0 };
  }

  try {
    const db = getSupabase();
    const { data } = await db
      .from("instances")
      .select(
        "id, member_id, fly_app_name, fly_machine_id, sidecar_admin_token, status, created_at",
      )
      .neq("status", "destroyed");

    const instances = (data ?? []) as CleanupInstanceRow[];
    const summary: OnboardingCleanupSummary = {
      destroyed: 0,
      evaluated: instances.length,
      skipped: 0,
      stopped: 0,
    };

    for (const instance of instances) {
      const [memberResult, configResult, onboardingResult] = await Promise.all([
        db
          .from("members")
          .select("id, telegram_user_id, telegram_bot_type")
          .eq("id", instance.member_id)
          .single(),
        db
          .from("member_configs")
          .select("llm_provider, llm_auth_mode, llm_model")
          .eq("member_id", instance.member_id)
          .single(),
        db
          .from("member_onboarding_states")
          .select("*")
          .eq("member_id", instance.member_id)
          .maybeSingle(),
      ]);

      if (!memberResult.data || !configResult.data) {
        summary.skipped += 1;
        continue;
      }

      const member = memberResult.data as CleanupMemberRow;
      const config = configResult.data as CleanupConfigRow;
      const onboardingState =
        (onboardingResult.data as MemberOnboardingStateRow | null) ?? null;

      const decision = await decideOnboardingCleanupAction({
        instance,
        member,
        config,
        onboardingState,
        now,
      });

      if (!decision) {
        summary.skipped += 1;
        continue;
      }

      if (decision.action === "destroyed") {
        await destroyInstance(instance.id);
        summary.destroyed += 1;
      } else if (instance.status !== "stopped") {
        await stopInstance(instance.id);
        summary.stopped += 1;
      }

      await recordCleanupOutcome({
        instance,
        member,
        config,
        onboardingState,
        decision,
        cleanedUpAt: now.toISOString(),
      });
    }

    return summary;
  } finally {
    await redis.del(REDIS_KEYS.onboardingCleanupLock);
  }
}

export function startOnboardingCleanupScheduler(): void {
  if (cleanupSchedulerStarted) {
    return;
  }

  cleanupSchedulerStarted = true;

  const run = () => {
    runOnboardingCleanupSweep().catch((error) => {
      console.error("[onboarding-cleanup] Sweep failed:", error);
    });
  };

  setTimeout(run, 15_000);
  setInterval(run, CLEANUP_INTERVAL_MS);
}
