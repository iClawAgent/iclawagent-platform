import type {
  BotType,
  MemberOnboardingCleanupAction,
  MemberOnboardingCleanupReason,
  MemberOnboardingStateRow,
  MemberOnboardingStatus,
  PortalOnboardingCurrentStep,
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

export function buildOnboardingCleanupPatch(args: {
  existingState: MemberOnboardingStateRow | null;
  llmProvider: string;
  llmAuthMode: string;
  llmModel: string;
  telegramMode: BotType;
  telegramLinked: boolean;
  llmComplete: boolean;
  currentStep: PortalOnboardingCurrentStep;
  cleanupAction: MemberOnboardingCleanupAction;
  cleanupReason: MemberOnboardingCleanupReason;
  cleanedUpAt: string;
  instanceCreatedAt: string;
  workspaceReady: boolean;
}): MemberOnboardingStatePatch {
  const existing = args.existingState;
  const nextStatus: MemberOnboardingStatus =
    args.currentStep === "done" ? "completed" : "in_progress";

  return {
    status: nextStatus,
    current_step: args.currentStep,
    llm_provider: args.llmProvider,
    llm_auth_mode: args.llmAuthMode,
    llm_model: args.llmModel,
    telegram_mode: args.telegramMode,
    llm_completed_at:
      args.llmComplete
        ? existing?.llm_completed_at ?? args.cleanedUpAt
        : existing?.llm_completed_at ?? null,
    instance_requested_at:
      existing?.instance_requested_at ?? args.instanceCreatedAt,
    instance_ready_at:
      args.workspaceReady
        ? existing?.instance_ready_at ?? args.cleanedUpAt
        : existing?.instance_ready_at ?? null,
    telegram_linked_at:
      args.telegramLinked
        ? existing?.telegram_linked_at ?? args.cleanedUpAt
        : existing?.telegram_linked_at ?? null,
    completed_at:
      args.currentStep === "done"
        ? existing?.completed_at ?? args.cleanedUpAt
        : existing?.completed_at ?? null,
    cleaned_up_at: args.cleanedUpAt,
    cleanup_action: args.cleanupAction,
    cleanup_reason: args.cleanupReason,
  };
}
