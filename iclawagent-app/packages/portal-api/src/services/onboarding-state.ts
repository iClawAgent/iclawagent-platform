import type {
  InstanceProvisionProgress,
  InstanceRow,
  MemberConfigRow,
  MemberOnboardingStateRow,
  MemberRow,
  PortalOnboardingCurrentStep,
  PortalOnboardingStateResponse,
  PortalOnboardingStatus,
  ProvisioningStage,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis, getSupabase } from "../env.js";
import {
  buildPortalOnboardingResumeState,
  buildReconciledOnboardingPatch,
  patchMemberOnboardingState,
} from "./member-onboarding-state.js";
import { buildPortalMemberConfigResponse } from "./member-config-state.js";
import {
  getBotUsernameForMember,
  getLatestTelegramDeepLink,
} from "./telegram-state.js";

type OnboardingMemberRow = Pick<
  MemberRow,
  "id" | "display_name" | "telegram_user_id" | "telegram_bot_type"
>;
type OnboardingConfigRow = MemberConfigRow;
type OnboardingInstanceRow = Pick<
  InstanceRow,
  "id" | "status" | "region" | "provider" | "created_at"
>;
type OnboardingPersistedRow = MemberOnboardingStateRow;

function isReadyInstance(status: InstanceRow["status"] | null): boolean {
  return status === "running" || status === "stopped";
}

function hasStepOneProgressInstance(
  instance: OnboardingInstanceRow | null,
): boolean {
  return Boolean(instance) && instance?.status !== "error";
}

function clampProgress(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function fallbackProgressForStage(
  stage: ProvisioningStage,
  startedAt: string,
): InstanceProvisionProgress {
  const updatedAt = new Date().toISOString();

  switch (stage) {
    case "waiting_for_machine":
      return {
        stage,
        progressPercent: 32,
        statusMessage: "Waiting for the workspace machine to start.",
        etaSec: 75,
        errorCode: null,
        startedAt,
        finishedAt: null,
        updatedAt,
      };
    case "patching_config":
      return {
        stage,
        progressPercent: 62,
        statusMessage: "Applying workspace configuration.",
        etaSec: 45,
        errorCode: null,
        startedAt,
        finishedAt: null,
        updatedAt,
      };
    case "onboarding_openclaw":
      return {
        stage,
        progressPercent: 80,
        statusMessage: "Starting OpenClaw and finishing first-run setup.",
        etaSec: 25,
        errorCode: null,
        startedAt,
        finishedAt: null,
        updatedAt,
      };
    case "syncing_auth":
      return {
        stage,
        progressPercent: 90,
        statusMessage: "Syncing authentication and workspace settings.",
        etaSec: 15,
        errorCode: null,
        startedAt,
        finishedAt: null,
        updatedAt,
      };
    case "failed":
      return {
        stage,
        progressPercent: 88,
        statusMessage: "Workspace setup stopped before it finished.",
        etaSec: null,
        errorCode: "provision_failed",
        startedAt,
        finishedAt: updatedAt,
        updatedAt,
      };
    case "ready":
      return {
        stage,
        progressPercent: 100,
        statusMessage: "Workspace ready.",
        etaSec: 0,
        errorCode: null,
        startedAt,
        finishedAt: updatedAt,
        updatedAt,
      };
    default:
      return {
        stage,
        progressPercent: 18,
        statusMessage: "Preparing the workspace request.",
        etaSec: 90,
        errorCode: null,
        startedAt,
        finishedAt: null,
        updatedAt,
      };
  }
}

function buildFallbackProvisionProgress(
  instance: OnboardingInstanceRow,
): InstanceProvisionProgress {
  if (instance.status === "error") {
    return fallbackProgressForStage("failed", instance.created_at);
  }

  if (isReadyInstance(instance.status)) {
    return fallbackProgressForStage("ready", instance.created_at);
  }

  const ageSec = Math.max(
    0,
    Math.round((Date.now() - Date.parse(instance.created_at)) / 1000),
  );

  if (ageSec < 20) {
    return fallbackProgressForStage("waiting_for_machine", instance.created_at);
  }

  if (ageSec < 75) {
    return fallbackProgressForStage("patching_config", instance.created_at);
  }

  if (ageSec < 140) {
    return fallbackProgressForStage("onboarding_openclaw", instance.created_at);
  }

  return fallbackProgressForStage("syncing_auth", instance.created_at);
}

async function loadProvisionProgress(
  instance: OnboardingInstanceRow,
): Promise<InstanceProvisionProgress> {
  if (instance.status !== "provisioning") {
    return buildFallbackProvisionProgress(instance);
  }

  const redis = getRedis();
  const raw = await redis.get<string>(
    `${REDIS_KEYS.instanceProvisionProgress}${instance.id}`,
  );

  if (!raw) {
    return buildFallbackProvisionProgress(instance);
  }

  try {
    const parsed = JSON.parse(raw) as Partial<InstanceProvisionProgress>;
    const fallback = buildFallbackProvisionProgress(instance);

    return {
      stage: parsed.stage ?? fallback.stage,
      progressPercent: clampProgress(
        parsed.progressPercent ?? fallback.progressPercent,
      ),
      statusMessage: parsed.statusMessage ?? fallback.statusMessage,
      etaSec:
        parsed.etaSec === undefined ? fallback.etaSec : parsed.etaSec ?? null,
      errorCode:
        parsed.errorCode === undefined
          ? fallback.errorCode
          : parsed.errorCode ?? null,
      startedAt: parsed.startedAt ?? fallback.startedAt,
      finishedAt:
        parsed.finishedAt === undefined ? fallback.finishedAt : parsed.finishedAt,
      updatedAt: parsed.updatedAt ?? fallback.updatedAt,
    };
  } catch {
    return buildFallbackProvisionProgress(instance);
  }
}

function deriveOnboardingStatus(args: {
  llmComplete: boolean;
  telegramComplete: boolean;
  workspaceReady: boolean;
  hasStartedOnboarding: boolean;
}): PortalOnboardingStatus {
  if (args.llmComplete && args.telegramComplete && args.workspaceReady) {
    return "completed";
  }

  if (args.hasStartedOnboarding) {
    return "in_progress";
  }

  return "not_started";
}

function deriveCurrentStep(args: {
  llmComplete: boolean;
  telegramComplete: boolean;
  instanceStatus: InstanceRow["status"] | null;
  workspaceReady: boolean;
}): PortalOnboardingCurrentStep {
  if (args.llmComplete && args.telegramComplete && args.workspaceReady) {
    return "done";
  }

  if (!args.llmComplete) {
    return "llm";
  }

  if (args.instanceStatus === "error") {
    return "workspace";
  }

  if (!args.telegramComplete) {
    return "telegram";
  }

  return "workspace";
}

export async function buildPortalOnboardingState(
  memberId: string,
): Promise<PortalOnboardingStateResponse | null> {
  const db = getSupabase();
  const [memberResult, configResult, instanceResult, persistedResult] =
    await Promise.all([
    db
      .from("members")
      .select("id, display_name, telegram_user_id, telegram_bot_type")
      .eq("id", memberId)
      .single(),
    db.from("member_configs").select("*").eq("member_id", memberId).single(),
    db
      .from("instances")
      .select("id, status, region, provider, created_at")
      .eq("member_id", memberId)
      .neq("status", "destroyed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("member_onboarding_states")
      .select("*")
      .eq("member_id", memberId)
      .maybeSingle(),
    ]);

  if (!memberResult.data) {
    return null;
  }

  // Auto-create member_configs if missing (handles members created
  // without a corresponding config row).
  if (!configResult.data) {
    const memberId_ = memberResult.data.id as string;
    await db.from("member_configs").upsert(
      {
        member_id: memberId_,
        llm_provider: "google",
        llm_auth_mode: "platform",
        llm_model: "gemini-2.0-flash",
        google_oauth_token_enc: null,
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
      { onConflict: "member_id", ignoreDuplicates: true },
    );
    const { data: freshConfig } = await db
      .from("member_configs")
      .select("*")
      .eq("member_id", memberId_)
      .single();
    if (!freshConfig) return null;
    (configResult as { data: unknown }).data = freshConfig;
  }

  const member = memberResult.data as OnboardingMemberRow;
  const configRow = configResult.data as OnboardingConfigRow;
  const instance = (instanceResult.data as OnboardingInstanceRow | null) ?? null;
  const persisted =
    (persistedResult.data as OnboardingPersistedRow | null) ?? null;

  const [config, botUsername, deepLink] = await Promise.all([
    buildPortalMemberConfigResponse(memberId, configRow),
    getBotUsernameForMember(memberId, member.telegram_bot_type),
    getLatestTelegramDeepLink(memberId, member.telegram_bot_type),
  ]);

  const telegramLinked = member.telegram_user_id !== null;
  const hasInstanceProgressEvidence = hasStepOneProgressInstance(instance);
  const hasStepOneProgressEvidence =
    hasInstanceProgressEvidence ||
    telegramLinked ||
    Boolean(persisted?.instance_ready_at) ||
    Boolean(persisted?.telegram_linked_at) ||
    Boolean(persisted?.completed_at);
  const hasStartedOnboardingEvidence =
    hasInstanceProgressEvidence ||
    Boolean(deepLink) ||
    telegramLinked ||
    member.telegram_bot_type === "byob";
  const hasDurableLlmCompletion =
    Boolean(persisted?.llm_completed_at) &&
    config.llmAuthMode !== "codex_oauth" &&
    (config.llmAuthMode !== "api_key" || config.llmApiKeyStatus === "set");
  // New multi-provider BYOK rule (Decision #6):
  // LLM step complete ⟺ (active provider has a stored credential) OR codex_oauth connected.
  const hasByokKeyForActiveProvider = config.llmApiKeyStatus === "set";
  const llmComplete =
    config.llmAuthMode === "codex_oauth"
      ? config.codexOAuthStatus === "connected"
      : hasByokKeyForActiveProvider ||
        hasDurableLlmCompletion ||
        hasStepOneProgressEvidence;
  const workspaceReady = isReadyInstance(instance?.status ?? null);
  const progress = instance
    ? await loadProvisionProgress(instance)
    : null;
  const status = deriveOnboardingStatus({
    llmComplete,
    telegramComplete: telegramLinked,
    workspaceReady,
    hasStartedOnboarding:
      hasStartedOnboardingEvidence ||
      Boolean(persisted?.llm_completed_at) ||
      Boolean(persisted?.instance_requested_at) ||
      Boolean(persisted?.telegram_linked_at) ||
      Boolean(persisted?.cleaned_up_at) ||
      persisted?.status === "in_progress" ||
      persisted?.status === "completed" ||
      config.llmAuthMode !== "platform" ||
      config.llmApiKeyStatus === "set",
  });
  const currentStep = deriveCurrentStep({
    llmComplete,
    telegramComplete: telegramLinked,
    instanceStatus: instance?.status ?? null,
    workspaceReady,
  });
  const resume = buildPortalOnboardingResumeState({
    cleanedUpAt: persisted?.cleaned_up_at ?? null,
    cleanupAction: persisted?.cleanup_action ?? null,
    cleanupReason: persisted?.cleanup_reason ?? null,
    currentInstanceCreatedAt: instance?.created_at ?? null,
    llmComplete,
    onboardingStatus: status,
  });
  const durableLlmComplete =
    config.llmAuthMode === "codex_oauth"
      ? llmComplete
      : workspaceReady || telegramLinked || Boolean(persisted?.llm_completed_at);

  await patchMemberOnboardingState(
    memberId,
    buildReconciledOnboardingPatch({
      existingState: persisted,
      status,
      currentStep,
      llmProvider: config.llmProvider,
      llmAuthMode: config.llmAuthMode,
      llmModel: config.llmModel,
      telegramMode: member.telegram_bot_type,
      durableLlmComplete,
      telegramLinked,
      instanceCreatedAt: instance?.created_at ?? null,
      workspaceReady,
    }),
    persisted,
  );

  return {
    status,
    currentStep,
    member: {
      id: member.id,
      displayName: member.display_name,
    },
    llm: {
      complete: llmComplete,
      authMode: config.llmAuthMode,
      provider: config.llmProvider,
      model: config.llmModel,
      apiKeyStatus: config.llmApiKeyStatus,
      codexOAuthStatus: config.codexOAuthStatus ?? "disconnected",
    },
    telegram: {
      complete: telegramLinked,
      linked: telegramLinked,
      telegramUserId: member.telegram_user_id,
      botType: member.telegram_bot_type,
      botUsername,
      deepLink,
    },
    instance: {
      exists: Boolean(instance),
      id: instance?.id ?? null,
      status: instance?.status ?? null,
      region: instance?.region ?? null,
      provider: instance?.provider ?? null,
      createdAt: instance?.created_at ?? null,
      ready: workspaceReady,
      stage: progress?.stage ?? null,
      progressPercent: progress?.progressPercent ?? 0,
      etaSec: progress?.etaSec ?? null,
      statusMessage: progress?.statusMessage ?? null,
      errorCode: progress?.errorCode ?? null,
    },
    resume,
  };
}
