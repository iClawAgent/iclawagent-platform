import type {
  DeviceCodePollResponse,
  PortalAuthMeResponse,
  PortalMemberConfigResponse,
  PortalSubscriptionResponse,
} from "@iclawagent/shared";

export const DEMO_TELEGRAM_USER_ID = 100000001;

export const demoMember: PortalAuthMeResponse = {
  id: "demo-member-amy",
  email: "amy@example.com",
  displayName: "Amy (demo)",
  avatarUrl: null,
  plan: "pro",
  status: "active",
  telegramUserId: DEMO_TELEGRAM_USER_ID,
  telegramBotType: "platform",
  createdAt: "2026-05-04T02:15:00.000Z",
  waitlistEnabled: true,
  waitlistStatus: "approved",
};

export const demoMemberConfig: PortalMemberConfigResponse = {
  memberId: demoMember.id,
  llmProvider: "openai",
  llmAuthMode: "api_key",
  llmModel: "gpt-4o-mini",
  llmApiKeyStatus: "set",
  googleOAuthStatus: "disconnected",
  codexOAuthStatus: "disconnected",
  timezone: "Asia/Taipei",
  preferredLanguage: "en",
  llmByokProviders: [
    { provider: "openai", status: "set", updated_at: "2026-05-04T02:21:00.000Z" },
    { provider: "anthropic", status: null, updated_at: null },
    { provider: "openrouter", status: null, updated_at: null },
  ],
};

/** Required by the API contract; no demo page renders it. */
export const demoSubscription: PortalSubscriptionResponse = {
  plan: demoMember.plan,
  provider: null,
  paddleSubscriptionId: null,
  status: "none",
};

/** Terminal state, so a poll could never look like a flow in progress. */
export const demoDevicePoll: DeviceCodePollResponse = { status: "expired" };
