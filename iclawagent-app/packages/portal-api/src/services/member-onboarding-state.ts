import type {
  BotType,
  MemberOnboardingCleanupAction,
  MemberOnboardingCleanupReason,
  MemberOnboardingStateRow,
  MemberOnboardingStatus,
  PortalOnboardingCurrentStep,
  PortalOnboardingResumeState,
  PortalOnboardingStatus,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";

export type MemberOnboardingStatePatch = Partial<
  Omit<MemberOnboardingStateRow, "member_id" | "created_at" | "updated_at">
>;

const DEFAULT_MEMBER_ONBOARDING_STATE: Omit<
  MemberOnboardingStateRow,
  "member_id" | "created_at" | "updated_at"
> = {
  status: "not_started",
  current_step: "llm",
  llm_provider: null,
  llm_auth_mode: null,
  llm_model: null,
  telegram_mode: "platform",
  llm_completed_at: null,
  instance_requested_at: null,
  instance_ready_at: null,
  telegram_linked_at: null,
  completed_at: null,
  cleaned_up_at: null,
  cleanup_action: null,
  cleanup_reason: null,
};

function cleanupMessage(args: {
  cleanupAction: MemberOnboardingCleanupAction | null;
  cleanupReason: MemberOnboardingCleanupReason | null;
}): string | null {
  if (args.cleanupReason === "stale_provisioning") {
    return "We cleaned up a workspace request that stalled before setup finished. Your saved choices are still here.";
  }

  if (args.cleanupAction === "stopped") {
    return "We paused an unused workspace to keep your Codex connection safe. Resume setup and we will continue from where you left off.";
  }

  if (args.cleanupAction === "destroyed") {
    return "We cleaned up an unused workspace and will prepare it again now. Your saved AI and Telegram choices are still here.";
  }

  return null;
}

function parseIsoDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export async function getMemberOnboardingState(
  memberId: string,
): Promise<MemberOnboardingStateRow | null> {
  const db = getSupabase();
  const { data } = await db
    .from("member_onboarding_states")
    .select("*")
    .eq("member_id", memberId)
    .maybeSingle();

  return (data as MemberOnboardingStateRow | null) ?? null;
}

export async function patchMemberOnboardingState(
  memberId: string,
  patch: MemberOnboardingStatePatch,
  existingState?: MemberOnboardingStateRow | null,
): Promise<MemberOnboardingStateRow | null> {
  const db = getSupabase();
  const current =
    existingState === undefined
      ? await getMemberOnboardingState(memberId)
      : existingState;

  if (!current) {
    const insertPayload = {
      member_id: memberId,
      ...DEFAULT_MEMBER_ONBOARDING_STATE,
      ...patch,
    } satisfies Record<string, unknown>;

    const { data, error } = await db
      .from("member_onboarding_states")
      .insert(insertPayload)
      .select("*")
      .single();

    if (error) {
      throw new Error(`Insert onboarding state: ${error.message}`);
    }

    return data as MemberOnboardingStateRow;
  }

  const nextPatch = Object.fromEntries(
    Object.entries(patch).filter(([key, value]) => {
      const currentValue = current[key as keyof MemberOnboardingStateRow];
      return currentValue !== value;
    }),
  ) as MemberOnboardingStatePatch;

  if (Object.keys(nextPatch).length === 0) {
    return current;
  }

  const { data, error } = await db
    .from("member_onboarding_states")
    .update(nextPatch)
    .eq("member_id", memberId)
    .select("*")
    .single();

  if (error) {
    throw new Error(`Update onboarding state: ${error.message}`);
  }

  return data as MemberOnboardingStateRow;
}

export function buildPortalOnboardingResumeState(args: {
  cleanedUpAt: string | null;
  cleanupAction: MemberOnboardingCleanupAction | null;
  cleanupReason: MemberOnboardingCleanupReason | null;
  currentInstanceCreatedAt: string | null;
  llmComplete: boolean;
  onboardingStatus: PortalOnboardingStatus;
}): PortalOnboardingResumeState {
  const cleanedUpAtMs = parseIsoDate(args.cleanedUpAt);
  const currentInstanceCreatedAtMs = parseIsoDate(args.currentInstanceCreatedAt);
  const recovered =
    cleanedUpAtMs !== null &&
    currentInstanceCreatedAtMs !== null &&
    currentInstanceCreatedAtMs > cleanedUpAtMs;
  const afterCleanup =
    cleanedUpAtMs !== null &&
    !recovered &&
    args.onboardingStatus !== "completed";

  return {
    afterCleanup,
    cleanedUpAt: afterCleanup ? args.cleanedUpAt : null,
    cleanupAction: afterCleanup ? args.cleanupAction : null,
    cleanupReason: afterCleanup ? args.cleanupReason : null,
    needsWorkspaceRecreate:
      afterCleanup &&
      args.cleanupAction === "destroyed" &&
      args.llmComplete &&
      currentInstanceCreatedAtMs === null,
    message: afterCleanup
      ? cleanupMessage({
          cleanupAction: args.cleanupAction,
          cleanupReason: args.cleanupReason,
        })
      : null,
  };
}

export function buildReconciledOnboardingPatch(args: {
  existingState: MemberOnboardingStateRow | null;
  status: PortalOnboardingStatus;
  currentStep: PortalOnboardingCurrentStep;
  llmProvider: string;
  llmAuthMode: string;
  llmModel: string;
  telegramMode: BotType;
  durableLlmComplete: boolean;
  telegramLinked: boolean;
  instanceCreatedAt: string | null;
  workspaceReady: boolean;
}): MemberOnboardingStatePatch {
  const now = new Date().toISOString();
  const existing = args.existingState;
  const nextStatus: MemberOnboardingStatus =
    args.status === "completed" ? "completed" : args.status;

  return {
    status: nextStatus,
    current_step: args.currentStep,
    llm_provider: args.llmProvider,
    llm_auth_mode: args.llmAuthMode,
    llm_model: args.llmModel,
    telegram_mode: args.telegramMode,
    llm_completed_at:
      args.durableLlmComplete
        ? existing?.llm_completed_at ?? now
        : existing?.llm_completed_at ?? null,
    instance_requested_at:
      args.instanceCreatedAt ?? existing?.instance_requested_at ?? null,
    instance_ready_at:
      args.workspaceReady
        ? existing?.instance_ready_at ?? now
        : existing?.instance_ready_at ?? null,
    telegram_linked_at:
      args.telegramLinked
        ? existing?.telegram_linked_at ?? now
        : existing?.telegram_linked_at ?? null,
    completed_at:
      args.status === "completed"
        ? existing?.completed_at ?? now
        : existing?.completed_at ?? null,
  };
}
