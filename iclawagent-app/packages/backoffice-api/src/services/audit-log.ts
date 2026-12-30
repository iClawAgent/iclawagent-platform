import {
  ACTION_CATEGORY,
  AUDIT_SCHEMA_VERSION,
  assertAuditPayloadSafe,
  normalizeAuditEmail,
  type AuditCategory,
  type AuditOutcome,
  type BackofficeActorType,
  type BackofficeAuditSource,
  type SanitizedChange,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import type { RequestContext } from "../middleware/request-context.js";

/**
 * Backoffice audit writer (Phase 1 foundation). Accepts already-sanitized
 * payloads — callers classify/redact fields via the shared registry before
 * calling this writer.
 *
 * Fail-open (ADR-0002 Decision 3 / D4): the insert is `await`ed so failures
 * are observable, but this function never throws.
 */

export interface BackofficeAuditActor {
  type: BackofficeActorType;
  /** Backoffice `users.id`. Required when type === 'admin'; must be null otherwise. */
  userId: string | null;
  /** Supabase Auth user id. Required when type === 'supabase_user'; must be null otherwise. */
  supabaseUserId: string | null;
  email: string | null;
  role: string | null;
}

export interface BackofficeAuditWriteInput {
  action: string;
  /** Defaults to ACTION_CATEGORY[action] when omitted. */
  category?: AuditCategory;
  outcome: AuditOutcome;
  targetType: string;
  targetId?: string | null;
  target?: Record<string, unknown>;
  targetMemberId?: string | null;
  changedFields?: string[];
  changes?: Record<string, SanitizedChange>;
  metadata?: Record<string, unknown>;
  source?: BackofficeAuditSource;
}

export async function writeBackofficeAudit(
  actor: BackofficeAuditActor,
  input: BackofficeAuditWriteInput,
  requestContext: RequestContext,
): Promise<void> {
  try {
    // P1 fix: enforce the shared field-classification registry at the write
    // path (it was previously advisory-only). A violation rejects this
    // specific insert — never the caller's business operation, since we are
    // already inside the fail-open try/catch below.
    assertAuditPayloadSafe({
      target: input.target,
      changes: input.changes,
      metadata: input.metadata,
    });

    const db = getSupabase();
    const category = input.category ?? ACTION_CATEGORY[input.action] ?? "security";

    // Actor-consistency: mirrors the migration's CHECK constraints so the
    // writer can never produce a row the DB would reject.
    const isAdmin = actor.type === "admin";
    const actorUserId = isAdmin ? actor.userId : null;

    const { error } = await db.from("backoffice_audit_logs").insert({
      request_id: requestContext.requestId,
      session_id: requestContext.sessionId,
      actor_type: actor.type,
      actor_user_id: actorUserId,
      actor_user_id_snapshot: actorUserId,
      actor_supabase_user_id: isAdmin ? null : actor.supabaseUserId,
      actor_email: normalizeAuditEmail(actor.email),
      actor_role: actor.role,
      target_member_id: input.targetMemberId ?? null,
      action: input.action,
      category,
      outcome: input.outcome,
      target_type: input.targetType,
      target_id: input.targetId ?? null,
      target: input.target ?? {},
      changed_fields: input.changedFields ?? [],
      changes: input.changes ?? {},
      metadata: input.metadata ?? {},
      schema_version: AUDIT_SCHEMA_VERSION,
      source: input.source ?? "backoffice-api",
      ip_address: null,
      user_agent: requestContext.userAgent,
    });

    if (error) {
      console.error("[backoffice-api] audit insert failed:", error, { action: input.action });
    }
  } catch (err) {
    // Never throw — audit failures must not affect the business operation.
    console.error("[backoffice-api] audit writer threw:", err, { action: input.action });
  }
}
