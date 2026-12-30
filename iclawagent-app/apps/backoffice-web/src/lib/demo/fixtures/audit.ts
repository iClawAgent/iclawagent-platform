import {
  ACTION_CATEGORY,
  AUDIT_SCHEMA_VERSION,
  BACKOFFICE_ACTIONS,
  buildAuditSummary,
  buildChange,
  buildSecretChange,
  PORTAL_ACTIONS,
} from "@iclawagent/shared";
import type {
  AuditActorDto,
  AuditDomain,
  AuditLogDetailDto,
  AuditOutcome,
} from "@iclawagent/shared";
import { demoAdmin } from "./auth";
import { demoBotBindings } from "./bots";
import { DEMO_IMAGE, demoInstances } from "./instances";
import { memberByName } from "./members";

interface AuditSeed {
  at: string;
  action: string;
  member: string | null;
  target: string;
  /** Defaults to the member's instance for "instance" targets, else the member id. */
  targetId?: string;
  outcome?: AuditOutcome;
  changes?: AuditLogDetailDto["changes"];
  metadata?: AuditLogDetailDto["metadata"];
}

// The page is shown as "Access Requests"; the shared summaries still say "waitlist".
const SUMMARY_OVERRIDES: Record<string, string> = {
  [PORTAL_ACTIONS.WAITLIST_APPLY]: "Requested access",
  [BACKOFFICE_ACTIONS.WAITLIST_APPROVE]: "Admin approved access request",
};

const P = PORTAL_ACTIONS;
const B = BACKOFFICE_ACTIONS;
const PREVIOUS_IMAGE = DEMO_IMAGE.replace(/:.*$/, ":oc.0411.sidecar.0414f");
const toStatus = (after: string, before?: string) => ({
  status: buildChange(before, after),
});
const upgraded = { image_version: buildChange(PREVIOUS_IMAGE, DEMO_IMAGE) };
const rotated = { api_key: buildSecretChange("present", "rotated") };

const PORTAL_SEEDS: AuditSeed[] = [
  { at: "2026-08-28T07:55:00Z", action: P.TELEGRAM_CREATE_LINK_TOKEN, member: "Xena", target: "telegram_link_token", targetId: "demo-link-4", metadata: { bot_type: "platform", bot_username: "example_shared_bot" } },
  { at: "2026-08-28T07:52:00Z", action: P.INSTANCE_PROVISION, member: "Xena", target: "instance", changes: toStatus("provisioning") },
  { at: "2026-08-27T09:31:00Z", action: P.LLM_CREDENTIAL_ROTATE, member: "Ben", target: "member_llm_credential", changes: rotated, metadata: { provider: "anthropic" } },
  { at: "2026-08-27T03:18:00Z", action: P.BACKUP_CREATE, member: "Amy", target: "backup", targetId: "demo-backup-07", changes: toStatus("completed") },
  { at: "2026-08-26T18:15:00Z", action: P.WAITLIST_APPLY, member: "Bella", target: "member", changes: toStatus("pending") },
  { at: "2026-08-26T08:05:00Z", action: P.SKILL_INSTALL, member: "Dana", target: "skill", targetId: "example-calendar" },
  { at: "2026-08-25T02:47:00Z", action: P.BACKUP_RESTORE, member: "Finn", target: "backup", targetId: "demo-backup-05", changes: { restore_status: buildChange(undefined, "restoring") } },
  { at: "2026-08-24T09:12:00Z", action: P.INSTANCE_STOP, member: "Quinn", target: "instance", changes: toStatus("stopped", "running") },
  { at: "2026-08-22T05:36:00Z", action: P.CONFIG_UPDATE_LLM, member: "Gail", target: "member_config", changes: { llm_model: buildChange("openrouter/auto", "gpt-4o-mini") } },
  { at: "2026-08-21T07:44:00Z", action: P.BACKUP_RESTORE, member: "Leo", target: "backup", targetId: "demo-backup-04", outcome: "failure", changes: { restore_status: buildChange(undefined, "failed") } },
  { at: "2026-08-20T01:29:00Z", action: P.GOOGLE_CONNECT, member: "Jack", target: "member_config", changes: { google_oauth_token_enc: buildSecretChange("absent", "present") } },
  { at: "2026-08-19T06:02:00Z", action: P.INSTANCE_START, member: "Amy", target: "instance", changes: toStatus("running", "stopped") },
  { at: "2026-08-19T05:58:00Z", action: P.INSTANCE_STOP, member: "Amy", target: "instance", changes: toStatus("stopped", "running") },
  { at: "2026-08-18T08:15:00Z", action: P.LLM_CREDENTIAL_ROTATE, member: "Finn", target: "member_llm_credential", changes: rotated, metadata: { provider: "openrouter" } },
  { at: "2026-08-13T04:20:00Z", action: P.TELEGRAM_CREATE_LINK_TOKEN, member: "Will", target: "telegram_link_token", targetId: "demo-link-3", metadata: { bot_type: "platform", bot_username: "example_shared_bot" } },
  { at: "2026-08-06T03:51:00Z", action: P.SKILL_UPDATE, member: "Kim", target: "skill", targetId: "example-search" },
  { at: "2026-07-29T02:10:00Z", action: P.CONFIG_UPDATE_PREFERENCES, member: "Mia", target: "member_config", changes: { timezone: buildChange("UTC", "Asia/Taipei") } },
  { at: "2026-07-17T04:15:00Z", action: P.TELEGRAM_BYOB_SETUP, member: "Olga", target: "member_telegram_bot", targetId: demoBotBindings[0].id, changes: { bot_token: buildSecretChange("absent", "present") }, metadata: { bot_type: "byob", bot_username: "example_byob_bot_3" } },
  { at: "2026-06-23T04:08:00Z", action: P.SKILL_INSTALL, member: "Amy", target: "skill", targetId: "example-search" },
  { at: "2026-06-05T11:15:00Z", action: P.TELEGRAM_BYOB_SETUP, member: "Ben", target: "member_telegram_bot", targetId: demoBotBindings[2].id, changes: { bot_token: buildSecretChange("absent", "present") }, metadata: { bot_type: "byob", bot_username: "example_byob_bot" } },
  { at: "2026-06-02T03:40:00Z", action: P.MEMBER_UPDATE_PROFILE, member: "Amy", target: "member", changes: { display_name: buildChange(null, "Amy") } },
  { at: "2026-06-01T04:15:00Z", action: P.INSTANCE_PROVISION, member: "Amy", target: "instance", changes: toStatus("provisioning") },
];

const DENIED = { target: "route", member: null, outcome: "denied", metadata: { reason: "forbidden_not_admin" } } as const;

const BACKOFFICE_SEEDS: AuditSeed[] = [
  { at: "2026-08-28T07:40:00Z", action: B.WAITLIST_APPROVE, member: "Xena", target: "member", changes: toStatus("approved", "pending") },
  { at: "2026-08-27T10:03:00Z", action: B.QUOTA_OVERRIDE, member: "Dana", target: "quota", changes: { daily_limit: buildChange(150, 200) } },
  { at: "2026-08-26T09:17:00Z", action: B.AUTH_DENIED, targetId: "/instances/batch-upgrade", ...DENIED },
  { at: "2026-08-24T09:10:00Z", action: B.INSTANCE_FORCE_STOP, member: "Hugo", target: "instance", changes: toStatus("stopped", "running") },
  { at: "2026-08-24T09:08:00Z", action: B.MEMBER_UPDATE_STATUS, member: "Hugo", target: "member", changes: toStatus("disabled", "active") },
  { at: "2026-08-21T08:30:00Z", action: B.INSTANCE_UPGRADE, member: "Leo", target: "instance", changes: upgraded },
  { at: "2026-08-20T03:25:00Z", action: B.INSTANCE_BATCH_UPGRADE, member: null, target: "instance_batch", targetId: "demo-batch-02", outcome: "partial", changes: upgraded },
  { at: "2026-08-19T03:05:00Z", action: B.INSTANCE_UPGRADE, member: "Amy", target: "instance", changes: upgraded },
  { at: "2026-08-18T03:12:00Z", action: B.INSTANCE_BATCH_UPGRADE, member: null, target: "instance_batch", targetId: "demo-batch-01", changes: upgraded },
  { at: "2026-08-14T06:48:00Z", action: B.AUTH_DENIED, targetId: "/members", ...DENIED },
  { at: "2026-08-11T17:15:00Z", action: B.WAITLIST_APPROVE, member: "Will", target: "member", changes: toStatus("approved", "pending") },
  { at: "2026-08-08T12:15:00Z", action: B.WAITLIST_APPROVE, member: "Vera", target: "member", changes: toStatus("approved", "pending") },
  { at: "2026-08-05T07:15:00Z", action: B.WAITLIST_APPROVE, member: "Uma", target: "member", changes: toStatus("approved", "pending") },
  { at: "2026-07-30T07:09:00Z", action: B.INSTANCE_UPGRADE, member: "Noah", target: "instance", outcome: "failure", changes: upgraded },
  { at: "2026-07-24T05:42:00Z", action: B.QUOTA_OVERRIDE, member: "Kim", target: "quota", outcome: "partial", changes: { sidecar_daily_limit: buildChange(300, 400) } },
  { at: "2026-07-09T08:14:00Z", action: B.BOT_BINDING_REVOKE, member: "Jack", target: "bot_binding", targetId: "demo-binding-00", changes: { ...toStatus("disconnected", "active"), telegram_bot_type: buildChange("byob", "platform") } },
  { at: "2026-06-26T02:36:00Z", action: B.MEMBER_UPDATE_STATUS, member: "Eli", target: "member", changes: toStatus("active", "disabled") },
  { at: "2026-06-25T06:21:00Z", action: B.MEMBER_UPDATE_STATUS, member: "Eli", target: "member", changes: toStatus("disabled", "active") },
];

function actorFor(domain: AuditDomain, seed: AuditSeed): AuditActorDto {
  if (domain === "portal" && seed.member) {
    const member = memberByName(seed.member);
    return { type: "member", memberId: member.id, email: member.email };
  }
  if (seed.action === B.AUTH_DENIED) {
    return {
      type: "supabase_user",
      supabaseUserId: "demo-outside-user",
      email: "outsider@example.com",
      userId: null,
      role: null,
    };
  }
  return { type: "admin", userId: demoAdmin.id, email: demoAdmin.email, role: demoAdmin.role };
}

function toDetail(domain: AuditDomain, seed: AuditSeed, index: number): AuditLogDetailDto {
  const n = String(index + 1).padStart(2, "0");
  const memberId = seed.member ? memberByName(seed.member).id : null;
  const instanceId = demoInstances.find((i) => i.memberId === memberId)?.id;
  const outcome = seed.outcome ?? "success";
  const changes = seed.changes ?? {};
  return {
    id: `00000000-0000-4000-${domain === "portal" ? "e" : "f"}000-0000000000${n}`,
    domain,
    occurredAt: seed.at,
    createdAt: seed.at,
    requestId: `demo-req-${domain}-${n}`,
    sessionId: null,
    action: seed.action,
    category: ACTION_CATEGORY[seed.action],
    outcome,
    summary:
      SUMMARY_OVERRIDES[seed.action] ??
      buildAuditSummary(seed.action, seed.target, outcome),
    actor: actorFor(domain, seed),
    target: {
      type: seed.target,
      id: seed.targetId ?? (seed.target === "instance" ? instanceId : memberId) ?? null,
    },
    targetMemberId: memberId,
    changedFields: Object.keys(changes),
    changes,
    metadata: seed.metadata ?? {},
    schemaVersion: AUDIT_SCHEMA_VERSION,
    source: domain === "portal" ? "portal-api" : "backoffice-api",
  };
}

/** Both lists are newest first, as the API returns them. */
export const demoAuditLogs: Record<AuditDomain, AuditLogDetailDto[]> = {
  portal: PORTAL_SEEDS.map((seed, i) => toDetail("portal", seed, i)),
  backoffice: BACKOFFICE_SEEDS.map((seed, i) => toDetail("backoffice", seed, i)),
};
