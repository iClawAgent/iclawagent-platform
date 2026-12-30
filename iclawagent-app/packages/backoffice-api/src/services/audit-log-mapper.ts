import {
  buildAuditSummary,
  isMetadataKeyVisible,
  pickVisibleMetadata,
  type AuditActorDto,
  type AuditLogDetailDto,
  type AuditLogListItemDto,
  type BackofficeAuditLogRow,
  type MergedAuditLogItemDto,
  type PortalAuditLogRow,
} from "@iclawagent/shared";

/**
 * Row -> camelCase read-DTO mapping for the Backoffice audit read API
 * (design §8.2/§8.3). Sibling of audit-log-read.ts, split out to keep both
 * files under the 400-line limit. Serving surface is always 'backoffice'.
 *
 * Contracts enforced here:
 * - `actor` branches on actor_type — actor_user_id is never blindly mapped.
 * - raw `target`/`metadata` JSONB are never dumped; metadata goes through
 *   pickVisibleMetadata (fail-closed) and target is derived {type,id} only.
 * - `changes` already carry write-time secret_state markers and pass through
 *   unchanged (no un-redaction, no re-hiding).
 * - member_email_snapshot is never SELECTed, so it can never appear here.
 */

const SURFACE = "backoffice" as const;

/** Read queries never SELECT member_email_snapshot or the raw target JSONB. */
export type PortalAuditReadRow = Omit<PortalAuditLogRow, "member_email_snapshot" | "target">;
export type BackofficeAuditReadRow = Omit<BackofficeAuditLogRow, "target">;

function mapPortalActor(row: PortalAuditReadRow): AuditActorDto {
  switch (row.actor_type) {
    case "member":
      return {
        type: "member",
        memberId: row.actor_member_id ?? row.member_id_snapshot,
        email: row.actor_email,
      };
    case "payment_provider":
      return {
        type: "payment_provider",
        memberId: row.member_id_snapshot,
        email: row.actor_email,
      };
    default:
      return { type: "system", email: row.actor_email };
  }
}

function mapBackofficeActor(row: BackofficeAuditReadRow): AuditActorDto {
  switch (row.actor_type) {
    case "admin":
      return {
        type: "admin",
        userId: row.actor_user_id_snapshot ?? row.actor_user_id,
        email: row.actor_email,
        role: row.actor_role,
      };
    case "supabase_user":
      // Denied-access security event: labelled by supabaseUserId, never as an
      // admin (userId/role stay null).
      return {
        type: "supabase_user",
        supabaseUserId: row.actor_supabase_user_id,
        email: row.actor_email,
        userId: null,
        role: null,
      };
    default:
      return { type: "system", email: row.actor_email };
  }
}

function baseListItem(
  row: PortalAuditReadRow | BackofficeAuditReadRow,
  actor: AuditActorDto,
): AuditLogListItemDto {
  return {
    id: row.id,
    occurredAt: row.occurred_at,
    requestId: row.request_id,
    action: row.action,
    category: row.category,
    outcome: row.outcome,
    summary: buildAuditSummary(row.action, row.target_type, row.outcome),
    actor,
    target: { type: row.target_type, id: row.target_id },
    changedFields: row.changed_fields ?? [],
  };
}

export function mapPortalListItem(row: PortalAuditReadRow): AuditLogListItemDto {
  return baseListItem(row, mapPortalActor(row));
}

export function mapBackofficeListItem(row: BackofficeAuditReadRow): AuditLogListItemDto {
  return baseListItem(row, mapBackofficeActor(row));
}

export function mapPortalMergedItem(row: PortalAuditReadRow): MergedAuditLogItemDto {
  return {
    ...mapPortalListItem(row),
    domain: "portal",
    targetMemberId: row.member_id_snapshot,
  };
}

export function mapBackofficeMergedItem(row: BackofficeAuditReadRow): MergedAuditLogItemDto {
  return {
    ...mapBackofficeListItem(row),
    domain: "backoffice",
    targetMemberId: row.target_member_id,
  };
}

function detailEnvelope(
  item: AuditLogListItemDto,
  row: PortalAuditReadRow | BackofficeAuditReadRow,
  domain: "portal" | "backoffice",
  targetMemberId: string | null,
): AuditLogDetailDto {
  return {
    ...item,
    domain,
    createdAt: row.created_at,
    sessionId: row.session_id,
    targetMemberId,
    changes: row.changes ?? {},
    metadata: pickVisibleMetadata(row.metadata, SURFACE),
    schemaVersion: row.schema_version,
    source: row.source,
    // Hidden unless deliberately flagged in METADATA_VISIBILITY.
    ...(isMetadataKeyVisible("user_agent", SURFACE) ? { userAgent: row.user_agent } : {}),
    ...(isMetadataKeyVisible("ip_address", SURFACE) ? { ipAddress: row.ip_address } : {}),
  };
}

export function mapPortalDetail(row: PortalAuditReadRow): AuditLogDetailDto {
  return detailEnvelope(mapPortalListItem(row), row, "portal", row.member_id_snapshot);
}

export function mapBackofficeDetail(row: BackofficeAuditReadRow): AuditLogDetailDto {
  return detailEnvelope(mapBackofficeListItem(row), row, "backoffice", row.target_member_id);
}
