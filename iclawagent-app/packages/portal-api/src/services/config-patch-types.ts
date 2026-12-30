import type { MemberConfigRow } from "@iclawagent/shared";

/** Prior-state snapshot read once at the top of the config PATCH flow. */
export type BeforeConfig = Pick<
  MemberConfigRow,
  | "llm_provider"
  | "llm_auth_mode"
  | "llm_model"
  | "google_oauth_token_enc"
  | "timezone"
  | "preferred_language"
> | null;

/**
 * Discriminated HTTP outcome for `PATCH /members/me/config`'s business logic.
 * The route handler only maps this to `c.json(outcome.body, outcome.status)`
 * — all status-code/body decisions live in the service layer.
 */
export type ConfigPatchOutcome =
  | { status: 400; body: { error: string; provider?: string } }
  | { status: 409; body: { error: string; provider?: string } }
  | { status: 500; body: { error: string } }
  | { status: 200; body: Record<string, unknown> };
