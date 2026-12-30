import type {
  BackofficeMemberDetailResponse,
  BackofficeMemberListItem,
} from "@iclawagent/shared";

const HOUR_MS = 3_600_000;
const FIRST_JOIN_MS = Date.UTC(2026, 5, 1, 2, 15);

export function addHours(iso: string, hours: number): string {
  return new Date(Date.parse(iso) + hours * HOUR_MS).toISOString();
}

// The last four have asked for access but have no instance yet (see waitlist.ts).
const NAMES = [
  "Amy", "Ben", "Chen", "Dana", "Eli", "Finn", "Gail", "Hugo", "Iris", "Jack",
  "Kim", "Leo", "Mia", "Noah", "Olga", "Pete", "Quinn", "Rosa", "Sam", "Tina",
  "Uma", "Vera", "Will", "Xena", "Yara", "Zane", "Abel", "Bella",
];

/** Members at or after this index have no instance and no linked Telegram account. */
export const FIRST_PENDING_INDEX = 24;
const PROVISIONING_NAME = "Xena";
const BYOB_NAMES = ["Ben", "Iris", "Olga"];

export const demoMembers: BackofficeMemberListItem[] = NAMES.map((name, i) => {
  const suffix = String(i + 1).padStart(2, "0");
  const linked = i < FIRST_PENDING_INDEX && name !== PROVISIONING_NAME;
  return {
    id: `00000000-0000-4000-8000-0000000000${suffix}`,
    email: `${name.toLowerCase()}@example.com`,
    displayName: name,
    plan: "pro",
    status: name === "Hugo" ? "disabled" : "active",
    telegramUserId: linked ? 100_000_001 + i : null,
    telegramBotType: BYOB_NAMES.includes(name) ? "byob" : "platform",
    createdAt: new Date(FIRST_JOIN_MS + i * 77 * HOUR_MS).toISOString(),
  };
});

export function memberByName(name: string): BackofficeMemberListItem {
  const member = demoMembers.find((m) => m.displayName === name);
  if (!member) throw new Error(`demo fixture: unknown member ${name}`);
  return member;
}

const LLM_CHOICES = [
  { provider: "openai", model: "gpt-4o-mini" },
  { provider: "anthropic", model: "anthropic/claude-sonnet-4-6" },
  { provider: "openrouter", model: "openrouter/auto" },
];

export function demoMemberDetail(
  id: string,
): BackofficeMemberDetailResponse | undefined {
  const index = demoMembers.findIndex((m) => m.id === id);
  if (index < 0) return undefined;
  const member = demoMembers[index];
  const hasInstance = index < FIRST_PENDING_INDEX;
  const usesOwnKey = index % 4 < 2;
  const llm = LLM_CHOICES[index % LLM_CHOICES.length];
  const updatedAt = addHours(member.createdAt, 26);

  return {
    member,
    config: {
      member_id: id,
      llm_provider: llm.provider,
      llm_auth_mode: usesOwnKey ? "api_key" : "platform",
      llm_model: llm.model,
      google_status: index % 4 === 1 && hasInstance ? "connected" : "disconnected",
      timezone: "Asia/Taipei",
      preferred_language: index % 2 === 0 ? "en" : "zh-TW",
      created_at: member.createdAt,
      updated_at: updatedAt,
      llm_byok_providers: usesOwnKey
        ? [{ provider: llm.provider, status: "set", updated_at: updatedAt }]
        : [],
    },
    quota: {
      member_id: id,
      daily_limit: 200,
      daily_used: hasInstance ? (index * 37 + 46) % 160 : 0,
      sidecar_daily_limit: 400,
      sidecar_daily_used: hasInstance ? (index * 53 + 88) % 320 : 0,
      trial_expires_at: null,
      reset_at: "2026-08-29T00:00:00.000Z",
      created_at: member.createdAt,
      updated_at: "2026-08-28T07:30:00.000Z",
    },
  };
}
