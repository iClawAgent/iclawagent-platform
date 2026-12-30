import {
  ACTION_CATEGORY,
  AUDIT_SCHEMA_VERSION,
  assertAuditPayloadSafe,
  normalizeAuditEmail,
  type AuditCategory,
  type AuditOutcome,
  type PortalActorType,
  type PortalAuditSource,
  type SanitizedChange,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import type { RequestContext } from "../middleware/request-context.js";

/**
 * Portal audit writer (Phase 1 foundation). Accepts already-sanitized
 * payloads (design §10.5) — callers are responsible for classifying/
 * redacting fields via the shared registry before calling this writer.
 *
 * Fail-open (ADR-0002 Decision 3 / D4): the insert is `await`ed so failures
 * are observable, but this function never throws. A Supabase hiccup must
 * never roll back or 500 a successful business operation.
 */

export interface PortalAuditActor {
  type: PortalActorType;
  /** Authenticated member id from c.var.user.id. Null for payment_provider/system actors. */
  memberId: string | null;
  email: string | null;
}

export interface PortalAuditWriteInput {
  action: string;
  /** Defaults to ACTION_CATEGORY[action] when omitted. */
  category?: AuditCategory;
  outcome: AuditOutcome;
  targetType: string;
  targetId?: string | null;
  target?: Record<string, unknown>;
  changedFields?: string[];
  changes?: Record<string, SanitizedChange>;
  metadata?: Record<string, unknown>;
  source?: PortalAuditSource;
}

export async function writePortalAudit(
  actor: PortalAuditActor,
  memberIdSnapshot: string,
  input: PortalAuditWriteInput,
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
    const email = normalizeAuditEmail(actor.email);

    const { error } = await db.from("portal_audit_logs").insert({
      request_id: requestContext.requestId,
      session_id: requestContext.sessionId,
      actor_type: actor.type,
      actor_member_id: actor.memberId,
      actor_email: email,
      member_id: memberIdSnapshot,
      member_id_snapshot: memberIdSnapshot,
      member_email_snapshot: email,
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
      source: input.source ?? "portal-api",
      ip_address: null,
      user_agent: requestContext.userAgent,
    });

    if (error) {
      console.error("[portal-api] audit insert failed:", error, { action: input.action });
    }
  } catch (err) {
    // Never throw — audit failures must not affect the business operation.
    console.error("[portal-api] audit writer threw:", err, { action: input.action });
  }
}
