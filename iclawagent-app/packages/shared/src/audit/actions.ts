// ============================================================================
// Audit Log Shared Registry — Action taxonomy (Phase 1 + Phase 2)
// ============================================================================
// Pure, no service env. Action names are TEXT (no PG enum, ADR-0002 Decision
// 2): this file is the single source of truth for the action vocabulary,
// categories, outcomes, and actor types. See:
//   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md
//   iclawagent-spec/adr/ADR-0002-audit-log-architecture.md
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

export const AUDIT_SCHEMA_VERSION = 1;

// ----------------------------------------------------------------------------
// Envelope unions
// ----------------------------------------------------------------------------

export type AuditCategory =
  | "member"
  | "config"
  | "instance"
  | "telegram"
  | "skill"
  | "backup"
  | "quota"
  | "billing"
  | "security";

export type AuditOutcome = "success" | "failure" | "denied" | "partial";

export type PortalAuditSource = "portal-api" | "payment-webhook";
export type BackofficeAuditSource = "backoffice-api";

/** Portal domain actor types (design §5.2). */
export type PortalActorType = "member" | "payment_provider" | "system";

/** Backoffice domain actor types (design §5.3). */
export type BackofficeActorType = "admin" | "supabase_user" | "system";

// ----------------------------------------------------------------------------
// Action taxonomy — Portal
// ----------------------------------------------------------------------------
// D2/Decision 6: `member_configs.llm_api_key_enc` was dropped by migration
// 00014. `portal.config.update_llm` covers ONLY the non-secret member_configs
// fields (llm_provider, llm_auth_mode, llm_model). Secret transitions for
// per-provider BYOK keys live on `portal.llm_credential.*` targeting
// `member_llm_credentials`, not on the config action.

export const PORTAL_ACTIONS = {
  MEMBER_UPDATE_PROFILE: "portal.member.update_profile",
  CONFIG_UPDATE_LLM: "portal.config.update_llm",
  CONFIG_UPDATE_PREFERENCES: "portal.config.update_preferences",
  LLM_CREDENTIAL_UPSERT: "portal.llm_credential.upsert",
  LLM_CREDENTIAL_ROTATE: "portal.llm_credential.rotate",
  LLM_CREDENTIAL_DELETE: "portal.llm_credential.delete",
  // D9: dedicated Google OAuth token actions, parallel to codex_oauth.*.
  GOOGLE_CONNECT: "portal.google.connect",
  GOOGLE_DISCONNECT: "portal.google.disconnect",
  CODEX_OAUTH_DISCONNECT: "portal.codex_oauth.disconnect",
  INSTANCE_PROVISION: "portal.instance.provision",
  INSTANCE_START: "portal.instance.start",
  INSTANCE_STOP: "portal.instance.stop",
  INSTANCE_DESTROY: "portal.instance.destroy",
  TELEGRAM_CREATE_LINK_TOKEN: "portal.telegram.create_link_token",
  // D2: BYOB taxonomy gap fill — design only listed link-token/bind actions.
  TELEGRAM_BYOB_SETUP: "portal.telegram.byob_setup",
  TELEGRAM_BYOB_REMOVE: "portal.telegram.byob_remove",
  SKILL_INSTALL: "portal.skill.install",
  SKILL_UPDATE: "portal.skill.update",
  SKILL_UNINSTALL: "portal.skill.uninstall",
  BACKUP_CREATE: "portal.backup.create",
  BACKUP_DELETE: "portal.backup.delete",
  BACKUP_RESTORE: "portal.backup.restore",
  CHECKOUT_START: "portal.checkout.start",
  SUBSCRIPTION_WEBHOOK_UPDATE: "portal.subscription.webhook_update",
  WAITLIST_APPLY: "portal.waitlist.apply",
} as const;

export type PortalAction = (typeof PORTAL_ACTIONS)[keyof typeof PORTAL_ACTIONS];

// D12: `portal.telegram.bind_account` is intentionally NOT in this registry.
// The bind happens in gatekeeper deep-link consumption (a non-audit surface
// per the plan); rely on TELEGRAM_CREATE_LINK_TOKEN + MEMBER_UPDATE_PROFILE.

// ----------------------------------------------------------------------------
// Action taxonomy — Backoffice
// ----------------------------------------------------------------------------

export const BACKOFFICE_ACTIONS = {
  MEMBER_UPDATE_STATUS: "backoffice.member.update_status",
  MEMBER_OVERRIDE_PLAN: "backoffice.member.override_plan",
  QUOTA_OVERRIDE: "backoffice.quota.override",
  BOT_BINDING_REVOKE: "backoffice.bot_binding.revoke",
  INSTANCE_FORCE_STOP: "backoffice.instance.force_stop",
  INSTANCE_DESTROY: "backoffice.instance.destroy",
  INSTANCE_UPGRADE: "backoffice.instance.upgrade",
  INSTANCE_BATCH_UPGRADE: "backoffice.instance.batch_upgrade",
  ZEABUR_SERVER_CREATE: "backoffice.zeabur_server.create",
  ZEABUR_SERVER_UPDATE: "backoffice.zeabur_server.update",
  ZEABUR_SERVER_RETIRE: "backoffice.zeabur_server.retire",
  // D8/Decision 9: supabase_user-denied auth, captured in the
  // adminAuthMiddleware rejection branch on a hardcoded high-risk allowlist.
  AUTH_DENIED: "backoffice.auth.denied",
  WAITLIST_APPROVE: "backoffice.waitlist.approve",
} as const;

export type BackofficeAction =
  (typeof BACKOFFICE_ACTIONS)[keyof typeof BACKOFFICE_ACTIONS];

// No `backoffice.llm_credential.*` write action exists — backoffice only
// reads credential status (design Non-Goals / ADR-0002 Decision 6).

// ----------------------------------------------------------------------------
// Action -> category mapping
// ----------------------------------------------------------------------------

export const ACTION_CATEGORY: Record<string, AuditCategory> = {
  [PORTAL_ACTIONS.MEMBER_UPDATE_PROFILE]: "member",
  [PORTAL_ACTIONS.CONFIG_UPDATE_LLM]: "config",
  [PORTAL_ACTIONS.CONFIG_UPDATE_PREFERENCES]: "config",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_UPSERT]: "config",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_ROTATE]: "config",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE]: "config",
  [PORTAL_ACTIONS.GOOGLE_CONNECT]: "config",
  [PORTAL_ACTIONS.GOOGLE_DISCONNECT]: "config",
  [PORTAL_ACTIONS.CODEX_OAUTH_DISCONNECT]: "config",
  [PORTAL_ACTIONS.INSTANCE_PROVISION]: "instance",
  [PORTAL_ACTIONS.INSTANCE_START]: "instance",
  [PORTAL_ACTIONS.INSTANCE_STOP]: "instance",
  [PORTAL_ACTIONS.INSTANCE_DESTROY]: "instance",
  [PORTAL_ACTIONS.TELEGRAM_CREATE_LINK_TOKEN]: "telegram",
  [PORTAL_ACTIONS.TELEGRAM_BYOB_SETUP]: "telegram",
  [PORTAL_ACTIONS.TELEGRAM_BYOB_REMOVE]: "telegram",
  [PORTAL_ACTIONS.SKILL_INSTALL]: "skill",
  [PORTAL_ACTIONS.SKILL_UPDATE]: "skill",
  [PORTAL_ACTIONS.SKILL_UNINSTALL]: "skill",
  [PORTAL_ACTIONS.BACKUP_CREATE]: "backup",
  [PORTAL_ACTIONS.BACKUP_DELETE]: "backup",
  [PORTAL_ACTIONS.BACKUP_RESTORE]: "backup",
  [PORTAL_ACTIONS.CHECKOUT_START]: "billing",
  [PORTAL_ACTIONS.SUBSCRIPTION_WEBHOOK_UPDATE]: "billing",
  [PORTAL_ACTIONS.WAITLIST_APPLY]: "member",

  [BACKOFFICE_ACTIONS.MEMBER_UPDATE_STATUS]: "member",
  [BACKOFFICE_ACTIONS.MEMBER_OVERRIDE_PLAN]: "member",
  [BACKOFFICE_ACTIONS.QUOTA_OVERRIDE]: "quota",
  [BACKOFFICE_ACTIONS.BOT_BINDING_REVOKE]: "telegram",
  [BACKOFFICE_ACTIONS.INSTANCE_FORCE_STOP]: "instance",
  [BACKOFFICE_ACTIONS.INSTANCE_DESTROY]: "instance",
  [BACKOFFICE_ACTIONS.INSTANCE_UPGRADE]: "instance",
  [BACKOFFICE_ACTIONS.INSTANCE_BATCH_UPGRADE]: "instance",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_CREATE]: "instance",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_UPDATE]: "instance",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_RETIRE]: "instance",
  [BACKOFFICE_ACTIONS.AUTH_DENIED]: "security",
  [BACKOFFICE_ACTIONS.WAITLIST_APPROVE]: "member",
};

/** Human-readable summary per action, used by future Phase 3 read APIs. */
export const ACTION_SUMMARY: Record<string, string> = {
  [PORTAL_ACTIONS.MEMBER_UPDATE_PROFILE]: "Updated profile",
  [PORTAL_ACTIONS.CONFIG_UPDATE_LLM]: "Updated LLM settings",
  [PORTAL_ACTIONS.CONFIG_UPDATE_PREFERENCES]: "Updated preferences",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_UPSERT]: "Added BYOK credential",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_ROTATE]: "Rotated BYOK credential",
  [PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE]: "Removed BYOK credential",
  [PORTAL_ACTIONS.GOOGLE_CONNECT]: "Connected Google account",
  [PORTAL_ACTIONS.GOOGLE_DISCONNECT]: "Disconnected Google account",
  [PORTAL_ACTIONS.CODEX_OAUTH_DISCONNECT]: "Disconnected Codex OAuth",
  [PORTAL_ACTIONS.INSTANCE_PROVISION]: "Provisioned instance",
  [PORTAL_ACTIONS.INSTANCE_START]: "Started instance",
  [PORTAL_ACTIONS.INSTANCE_STOP]: "Stopped instance",
  [PORTAL_ACTIONS.INSTANCE_DESTROY]: "Destroyed instance",
  [PORTAL_ACTIONS.TELEGRAM_CREATE_LINK_TOKEN]: "Generated Telegram link token",
  [PORTAL_ACTIONS.TELEGRAM_BYOB_SETUP]: "Connected own Telegram bot",
  [PORTAL_ACTIONS.TELEGRAM_BYOB_REMOVE]: "Disconnected own Telegram bot",
  [PORTAL_ACTIONS.SKILL_INSTALL]: "Installed skill",
  [PORTAL_ACTIONS.SKILL_UPDATE]: "Updated skill",
  [PORTAL_ACTIONS.SKILL_UNINSTALL]: "Uninstalled skill",
  [PORTAL_ACTIONS.BACKUP_CREATE]: "Created backup",
  [PORTAL_ACTIONS.BACKUP_DELETE]: "Deleted backup",
  [PORTAL_ACTIONS.BACKUP_RESTORE]: "Restored backup",
  [PORTAL_ACTIONS.CHECKOUT_START]: "Started checkout",
  [PORTAL_ACTIONS.SUBSCRIPTION_WEBHOOK_UPDATE]: "Subscription updated by provider",
  [PORTAL_ACTIONS.WAITLIST_APPLY]: "Joined the waitlist",

  [BACKOFFICE_ACTIONS.MEMBER_UPDATE_STATUS]: "Admin updated member status",
  [BACKOFFICE_ACTIONS.MEMBER_OVERRIDE_PLAN]: "Admin overrode member plan",
  [BACKOFFICE_ACTIONS.QUOTA_OVERRIDE]: "Admin updated quota",
  [BACKOFFICE_ACTIONS.BOT_BINDING_REVOKE]: "Admin revoked BYOB binding",
  [BACKOFFICE_ACTIONS.INSTANCE_FORCE_STOP]: "Admin force-stopped instance",
  [BACKOFFICE_ACTIONS.INSTANCE_DESTROY]: "Admin destroyed instance",
  [BACKOFFICE_ACTIONS.INSTANCE_UPGRADE]: "Admin upgraded instance image",
  [BACKOFFICE_ACTIONS.INSTANCE_BATCH_UPGRADE]: "Admin batch-upgraded instances",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_CREATE]: "Admin created Zeabur server",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_UPDATE]: "Admin updated Zeabur server",
  [BACKOFFICE_ACTIONS.ZEABUR_SERVER_RETIRE]: "Admin retired Zeabur server",
  [BACKOFFICE_ACTIONS.AUTH_DENIED]: "Denied non-admin access attempt",
  [BACKOFFICE_ACTIONS.WAITLIST_APPROVE]: "Admin approved waitlist entry",
};

/**
 * Build a stable, generic summary for an action. Falls back to a
 * category/target/outcome-derived phrase for unknown actions so future
 * read APIs never need to dump raw metadata (design §8.1).
 */
export function buildAuditSummary(
  action: string,
  targetType: string,
  outcome: AuditOutcome,
): string {
  const known = ACTION_SUMMARY[action];
  if (known) return outcome === "success" ? known : `${known} (${outcome})`;
  return `${action} on ${targetType} (${outcome})`;
}
