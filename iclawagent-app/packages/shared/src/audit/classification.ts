// ============================================================================
// Audit Log Shared Registry — Field classification + redaction helpers
// ============================================================================
// Pure, no service env. See:
//   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md
//   iclawagent-spec/adr/ADR-0002-audit-log-architecture.md
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

// ----------------------------------------------------------------------------
// Field classification registry
// ----------------------------------------------------------------------------

export type FieldClassification =
  | "plain"
  | "identifier"
  | "secret_state"
  | "sensitive_metadata"
  | "forbidden";

/**
 * Sanitized secret-field state transitions (design §5.4/§9.2). Raw values,
 * ciphertext, and tokens are never emitted — only these markers.
 */
export type SecretState = "absent" | "present" | "rotated" | "cleared" | "unchanged";

/** Static field-name classification. Unlisted fields fall back to `forbidden` via `classifyField`. */
export const FIELD_CLASSIFICATION: Record<string, FieldClassification> = {
  // plain
  plan: "plain",
  status: "plain",
  timezone: "plain",
  preferred_language: "plain",
  region: "plain",
  capacity: "plain",
  max_instances: "plain",
  display_name: "plain",
  llm_provider: "plain",
  llm_auth_mode: "plain",
  llm_model: "plain",
  openrouter_referer: "plain",
  openrouter_title: "plain",
  bot_type: "plain",
  telegram_bot_type: "plain",
  code: "plain",
  cloud: "plain",
  labels: "plain",
  image_version: "plain",
  install_status: "plain",
  restore_status: "plain",
  daily_limit: "plain",
  sidecar_daily_limit: "plain",
  trial_expires_at: "plain",
  expires_at: "plain",
  bot_username: "plain",
  retired_at: "plain",
  label: "plain",
  enabled: "plain",
  applied_at: "plain",
  approved_at: "plain",

  // identifier — stable ids/slugs; never derived network routes.
  member_id: "identifier",
  instance_id: "identifier",
  provider: "identifier",
  base_url: "identifier",
  skill_slug: "identifier",
  slug: "identifier",
  zeabur_server_id: "identifier",
  bot_binding_id: "identifier",
  telegram_user_id: "identifier",
  approved_by: "identifier",

  // secret_state — never raw/ciphertext, only transition markers.
  api_key_enc: "secret_state",
  /** @deprecated Column dropped by migration 00014; kept for legacy reference only. */
  llm_api_key_enc: "secret_state",
  llm_api_key: "secret_state",
  bot_token_enc: "secret_state",
  bot_token: "secret_state",
  webhook_secret: "secret_state",
  google_oauth_token_enc: "secret_state",
  codex_oauth: "secret_state",
  openai_oauth_refresh_token_enc: "secret_state",

  // sensitive_metadata — allowlisted summaries/hashes only.
  paddle_event_id: "sensitive_metadata",
  customer_id_hash: "sensitive_metadata",
  subscription_id_hash: "sensitive_metadata",
  device_flow_id_hash: "sensitive_metadata",

  // forbidden — never store (design §9.1/§9.4 route-drift + secret constraint).
  authorization: "forbidden",
  cookie: "forbidden",
  supabase_jwt: "forbidden",
  orchestrator_internal_token: "forbidden",
  sidecar_admin_token: "forbidden",
  hooks_token: "forbidden",
  gateway_token: "forbidden",
  webhook_url: "forbidden",
  gatekeeper_webhook_base: "forbidden",
  internal_endpoint: "forbidden",
  machine_id: "forbidden",
  deep_link_token: "forbidden",
  fly_machine_id: "forbidden",
};

/** Skill env keys that may be stored as `plain` instead of the `secret_state` default. */
const PLAIN_SKILL_ENV_KEYS = new Set<string>(["enabled", "timezone", "region"]);

/**
 * Dynamic classifier for `portal.skill.update`'s arbitrary `env` map (design
 * §6: "must declare either an allowlist or a classifier callback"). Skill env
 * keys default to `secret_state` unless explicitly allowlisted as `plain`.
 */
export function classifySkillEnvKey(key: string): FieldClassification {
  return PLAIN_SKILL_ENV_KEYS.has(key) ? "plain" : "secret_state";
}

/** Classify an arbitrary field name; unknown fields default to `forbidden` (fail closed). */
export function classifyField(field: string): FieldClassification {
  if (field.startsWith("skill_env.")) {
    return classifySkillEnvKey(field.slice("skill_env.".length));
  }
  if (field.startsWith("skill_secret.")) return "secret_state";
  return FIELD_CLASSIFICATION[field] ?? "forbidden";
}

/** Fields that must never appear in an audit payload, for defense-in-depth assertions in tests. */
export const FORBIDDEN_SUBSTRINGS = [
  "GATEKEEPER_WEBHOOK_BASE",
  "/wh/",
  "ORCHESTRATOR_INTERNAL_TOKEN",
  "sidecar_admin_token",
  "hooks_token",
  "gateway_token",
  "webhook_secret",
  "deepLinkToken",
  "machineId",
];

// ----------------------------------------------------------------------------
// Change-value helpers
// ----------------------------------------------------------------------------

export interface SanitizedChange {
  before: unknown;
  after: unknown;
  redacted?: boolean;
}

/**
 * Build a plain/identifier before-after change entry (never used for
 * secret_state fields). Normalizes `undefined` to `null` on both sides —
 * Supabase-js serializes insert payloads via `JSON.stringify`, which silently
 * drops object keys whose value is `undefined`. Without this normalization a
 * common "no prior/no resulting state" call (e.g. `buildChange(undefined,
 * server.code)` for a create, or `buildChange(slug, undefined)` for a
 * delete) would persist `changes.<field>` missing the `before`/`after` key
 * entirely instead of storing it present-as-null, producing a non-uniform
 * JSONB shape across rows for the same conceptual case (P1 fix).
 */
export function buildChange(before: unknown, after: unknown): SanitizedChange {
  return {
    before: before === undefined ? null : before,
    after: after === undefined ? null : after,
  };
}

/** Build a secret_state transition entry. Never pass raw or encrypted values here. */
export function buildSecretChange(before: SecretState, after: SecretState): SanitizedChange {
  return { before, after, redacted: true };
}

/**
 * Derive a secret_state transition from existence booleans. Does not know
 * whether an already-present secret's value actually changed — callers that
 * can distinguish "rotate" from "no-op re-save" should pass the more specific
 * transition directly via `buildSecretChange`.
 */
export function deriveSecretTransition(
  existedBefore: boolean,
  existsAfter: boolean,
): SecretState {
  if (!existedBefore && existsAfter) return "present";
  if (existedBefore && existsAfter) return "rotated";
  if (existedBefore && !existsAfter) return "cleared";
  return "unchanged";
}

/**
 * Normalize an actor email before an audit insert. Both `authMiddleware`
 * (`email: user.email ?? ''`) and `adminAuthMiddleware` can surface an
 * empty-string email; normalize it to `null` so snapshot/erasure `IS NULL`
 * queries stay sound (Edge Case 7).
 */
export function normalizeAuditEmail(email: string | null | undefined): string | null {
  if (email === null || email === undefined) return null;
  const trimmed = email.trim();
  return trimmed.length > 0 ? trimmed : null;
}
