import type {
  BotType,
  DeviceCodeStartResponse,
  PortalInstanceResponse,
  PortalOnboardingStateResponse,
  PortalWaitlistStatus,
} from "@iclawagent/shared";

export type SetupStepId = "llm" | "telegram" | "workspace" | "done";
export type StepVisualStatus =
  | "complete"
  | "current"
  | "pending"
  | "working"
  | "error";
export type WorkspaceSetupState = "waiting" | "preparing" | "ready" | "failed";

export interface SetupMessage {
  type: "success" | "error" | "info";
  text: string;
}

export const DEFAULT_REGION = "tencent-sv";
export const STATUS_POLL_MS = 4000;
export const SUCCESS_PROMPTS = [
  "Summarize my unread messages",
  "Help me draft a reply",
  "Start a new workspace note",
];

export const LLM_PROVIDERS = [
  { value: "google", label: "Google" },
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
] as const;

export const MODELS: Record<string, { value: string; label: string }[]> = {
  google: [
    { value: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
    { value: "gemini-2.0-pro", label: "Gemini 2.0 Pro" },
    { value: "gemini-1.5-pro", label: "Gemini 1.5 Pro" },
  ],
  openai: [
    { value: "gpt-4o", label: "GPT-4o" },
    { value: "gpt-4o-mini", label: "GPT-4o Mini" },
    { value: "gpt-4-turbo", label: "GPT-4 Turbo" },
  ],
  anthropic: [
    { value: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" },
    { value: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku" },
  ],
};

export const AUTH_MODE_OPTIONS = [
  {
    value: "platform",
    title: "Platform token",
    eyebrow: "Recommended",
    description: "Fastest way to get started with the platform-managed key.",
  },
  {
    value: "api_key",
    title: "API Key (BYOK)",
    description: "Use your own provider key and keep the rest of the flow guided.",
  },
  {
    value: "codex_oauth",
    title: "OpenAI Codex OAuth",
    description: "Connect your OpenAI account after the workspace is ready enough.",
  },
] as const;

export const TELEGRAM_MODE_OPTIONS: Array<{
  value: BotType;
  title: string;
  eyebrow?: string;
  description: string;
}> = [
  {
    value: "platform",
    title: "Official Bot",
    eyebrow: "Recommended",
    description: "One tap to start with the shared iClawAgent bot.",
  },
  {
    value: "byob",
    title: "Bring Your Own Bot",
    description: "Use your own BotFather token and keep your own bot identity.",
  },
];

export interface DerivedOnboardingState {
  activeStep: SetupStepId;
  currentInstance: PortalInstanceResponse | null;
  hasIncompleteSetup: boolean;
  llmComplete: boolean;
  region: string;
  setupComplete: boolean;
  telegramComplete: boolean;
  workspaceState: WorkspaceSetupState;
}

export function getCurrentInstance(
  instance: PortalOnboardingStateResponse["instance"] | null,
): PortalInstanceResponse | null {
  if (!instance?.exists || !instance.id || !instance.status || !instance.region) {
    return null;
  }

  return {
    id: instance.id,
    status: instance.status,
    region: instance.region,
    provider: instance.provider ?? "zeabur",
    createdAt: instance.createdAt ?? new Date(0).toISOString(),
  };
}

export function isReadyInstance(
  instance: PortalInstanceResponse | null,
): boolean {
  return Boolean(
    instance && (instance.status === "running" || instance.status === "stopped"),
  );
}

export function getWorkspaceState(
  instance: PortalInstanceResponse | null,
): WorkspaceSetupState {
  if (!instance) return "waiting";
  if (instance.status === "provisioning") return "preparing";
  if (instance.status === "error") return "failed";
  if (isReadyInstance(instance)) return "ready";
  return "waiting";
}

export function getPrimaryBotUsername(
  botUsername: string | null | undefined,
): string {
  return (
    botUsername ??
    process.env.NEXT_PUBLIC_PLATFORM_BOT_USERNAME ??
    "example_shared_bot"
  );
}

export function deriveOnboardingState(
  onboarding: PortalOnboardingStateResponse | null,
): DerivedOnboardingState {
  const currentInstance = getCurrentInstance(onboarding?.instance ?? null);
  const workspaceState = getWorkspaceState(currentInstance);
  const telegramComplete = Boolean(onboarding?.telegram.complete);
  const llmComplete = Boolean(onboarding?.llm.complete);
  const setupComplete = onboarding?.status === "completed";
  const activeStep = (onboarding?.currentStep ?? "llm") as SetupStepId;

  return {
    activeStep,
    currentInstance,
    hasIncompleteSetup: onboarding?.status !== "completed",
    llmComplete,
    region: currentInstance?.region ?? DEFAULT_REGION,
    setupComplete,
    telegramComplete,
    workspaceState,
  };
}

export function getStepVisualStatus(args: {
  activeStep: SetupStepId;
  llmComplete: boolean;
  step: Exclude<SetupStepId, "done">;
  telegramComplete: boolean;
  workspaceState: WorkspaceSetupState;
}): StepVisualStatus {
  if (args.step === "llm") {
    if (args.llmComplete) return "complete";
    return args.activeStep === "llm" ? "current" : "pending";
  }

  if (args.step === "telegram") {
    if (args.telegramComplete) return "complete";
    return args.activeStep === "telegram" ? "current" : "pending";
  }

  if (args.workspaceState === "ready") return "complete";
  if (args.workspaceState === "failed") return "error";
  if (args.workspaceState === "preparing") {
    return args.activeStep === "telegram" ? "working" : "current";
  }
  return args.activeStep === "workspace" ? "current" : "pending";
}

export function getAuthModeLabel(authMode: string): string {
  switch (authMode) {
    case "api_key":
      return "API Key (BYOK)";
    case "codex_oauth":
      return "OpenAI Codex OAuth";
    default:
      return "Platform token";
  }
}

export function getWorkspaceCopy(
  workspaceState: WorkspaceSetupState,
): {
  description: string;
  title: string;
} {
  switch (workspaceState) {
    case "preparing":
      return {
        title: "Preparing workspace",
        description: "We are starting OpenClaw in the background while you finish Telegram.",
      };
    case "ready":
      return {
        title: "Workspace ready",
        description: "The workspace is warm and ready for the first Telegram message.",
      };
    case "failed":
      return {
        title: "Workspace needs attention",
        description: "Provisioning stopped early. Retry to prepare a fresh workspace.",
      };
    default:
      return {
        title: "Ready to create",
        description: "Create your OpenClaw instance when you are ready.",
      };
  }
}

export function getTelegramModeLabel(botType: BotType): string {
  return botType === "byob" ? "Bring Your Own Bot" : "Official Bot";
}

export function normaliseCodexOAuthStatus(
  raw: "connected" | "pending" | "disconnected" | null | undefined,
): "connected" | "disconnected" {
  return raw === "connected" ? "connected" : "disconnected";
}

export type CodexUiPhase =
  | "connected"
  | "device-code"
  | "syncing-post-auth"
  | "syncing-long-wait"
  | "timed-out"
  | "idle";

export function computeCodexUiPhase(args: {
  codexOAuthStatus: "connected" | "disconnected";
  deviceCodeData: DeviceCodeStartResponse | null;
  syncingCodex: boolean;
  waitingForCodexSync: boolean;
  codexSyncTimedOut: boolean;
}): CodexUiPhase {
  if (args.codexOAuthStatus === "connected") return "connected";
  if (args.deviceCodeData) return "device-code";
  if (args.syncingCodex) return "syncing-post-auth";
  if (args.waitingForCodexSync) return "syncing-long-wait";
  if (args.codexSyncTimedOut) return "timed-out";
  return "idle";
}

// ─── Waitlist gate (D15/D22/D24) ────────────────────────────────────────────

export type WaitlistGateState = "open" | "gate-apply" | "gate-pending";

/**
 * D15: takes only `(enabled, status)` — there is no `hasInstance` term.
 * Rev 1 included one; it contradicted the D11 Telegram guard (which has no
 * instance exemption) and made the §10 backfill's "precondition vs
 * optimisation" status self-contradictory. See the handoff plan's D15.
 */
export function resolveWaitlistGate(input: {
  enabled: boolean;
  status: PortalWaitlistStatus;
}): WaitlistGateState {
  if (!input.enabled || input.status === "approved") return "open";
  return input.status === "pending" ? "gate-pending" : "gate-apply";
}

/**
 * Duck-types an `ApiError`-shaped rejection without importing `@/lib/api`
 * (which pulls in `@/lib/supabase/client`) — keeps this module import-light
 * and directly unit-testable with no jsdom, matching the
 * `onboarding-codex-phase.test.ts` precedent. `request()` throws a raw
 * `TypeError` on network failure (`lib/api.ts:35-52`), which has neither
 * `code` nor `status`, so it safely falls through to `null` here.
 */
function apiErrorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string" &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    return (error as { code: string }).code;
  }
  return null;
}

const MEMBER_GATE_MESSAGES: Record<string, string> = {
  waitlist_not_approved:
    "Your access request is waiting for approval. You'll be able to create a workspace once an admin approves it.",
  member_disabled: "Your account is disabled. Contact support to restore access.",
  waitlist_check_unavailable:
    "We could not verify your account status right now. This is temporary — please try again in a moment.",
};

const MEMBER_GATE_TERMINAL_CODES = new Set(["waitlist_not_approved", "member_disabled"]);

/**
 * §5 error mapping (D22) — the three waitlist-guard codes shared by
 * `api.instances.create` (5 sites) and the Telegram actions (5 sites: D11
 * gates `POST /telegram/link` + `POST /telegram/byob`, and FR-3 keeps
 * `/dashboard/telegram` reachable for non-approved members). Returns `null`
 * for anything else (`provision_failed`, `PLACEMENT_POOL_EXHAUSTED`, a raw
 * `TypeError`, ...) so the caller keeps its own existing generic copy.
 */
export function memberGateMessage(error: unknown): string | null {
  const code = apiErrorCode(error);
  if (!code) return null;
  return MEMBER_GATE_MESSAGES[code] ?? null;
}

/**
 * Whether a `memberGateMessage`-mapped error is terminal (no retry
 * affordance) per the §5 table. `waitlist_check_unavailable` is the one
 * retryable code — it is an outage, not a policy denial (D3).
 */
export function isMemberGateErrorTerminal(error: unknown): boolean {
  const code = apiErrorCode(error);
  return Boolean(code && MEMBER_GATE_TERMINAL_CODES.has(code));
}

const WAITLIST_APPLY_MESSAGES: Record<string, string> = {
  waitlist_disabled:
    "Access requests are no longer needed — you can create a workspace right away. Refresh the page to continue.",
  member_not_found: "We could not find your account. Please sign out and sign in again.",
  rate_limit_exceeded: "Too many requests. Please wait a minute and try again.",
};

const WAITLIST_APPLY_TERMINAL_CODES = new Set(["waitlist_disabled", "member_not_found"]);

/**
 * D24 — the `POST /waitlist` apply-flow mapper for `<JoinWaitlistButton />`.
 * Unlike `memberGateMessage`, this always returns copy: it is the feature's
 * primary CTA, so every failure (including an unmapped 500 or a raw
 * `TypeError` from a network failure) needs *some* message.
 */
export function waitlistApplyMessage(error: unknown): string {
  const code = apiErrorCode(error);
  if (code && WAITLIST_APPLY_MESSAGES[code]) return WAITLIST_APPLY_MESSAGES[code];
  if (error instanceof TypeError) {
    return "We could not reach the server. Please check your connection and try again.";
  }
  return "Something went wrong. Please try again.";
}

/**
 * Whether a `waitlistApplyMessage`-mapped error is terminal (offer a
 * `Refresh`/sign-out action instead of re-enabling the button) per the §5
 * "Apply flow" table (D24).
 */
export function isWaitlistApplyErrorTerminal(error: unknown): boolean {
  const code = apiErrorCode(error);
  return Boolean(code && WAITLIST_APPLY_TERMINAL_CODES.has(code));
}
