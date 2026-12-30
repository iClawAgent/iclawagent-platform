import {
  encodeAuditCursor,
  type AuditCursor,
  type AuditDomain,
  type AuditLogDetailDto,
  type AuditLogListItemDto,
  type AuditLogListResponse,
  type BackofficeAuditListQuery,
  type MergedAuditCursor,
  type MergedAuditLogItemDto,
  type MergedAuditLogListResponse,
  type PortalAuditListQuery,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import {
  mapBackofficeDetail,
  mapBackofficeListItem,
  mapBackofficeMergedItem,
  mapPortalDetail,
  mapPortalListItem,
  mapPortalMergedItem,
  type BackofficeAuditReadRow,
  type PortalAuditReadRow,
} from "./audit-log-mapper.js";

/**
 * Backoffice audit READ service (design §8.2). The sanctioned cross-domain
 * read path: one service-role client reads BOTH audit tables (RLS is bypassed
 * by design — adminAuthMiddleware on the route mount is the sole access
 * gate). Keyset pagination on (occurred_at DESC, id DESC); the merged member
 * timeline adds `domain ASC` as the middle sort key (D-sort). The write
 * service (audit-log.ts) is untouched.
 */

// member_email_snapshot (PII, D-email) and the raw `target` JSONB are never
// SELECTed. ip_address/user_agent are fetched but exposed by the mapper only
// when flagged visible.
const PORTAL_READ_COLUMNS =
  "id, occurred_at, created_at, request_id, session_id, actor_type, actor_member_id, " +
  "actor_email, member_id, member_id_snapshot, action, category, outcome, target_type, " +
  "target_id, changed_fields, changes, metadata, schema_version, source, ip_address, user_agent";

const BACKOFFICE_READ_COLUMNS =
  "id, occurred_at, created_at, request_id, session_id, actor_type, actor_user_id, " +
  "actor_user_id_snapshot, actor_supabase_user_id, actor_email, actor_role, target_member_id, " +
  "action, category, outcome, target_type, target_id, changed_fields, changes, metadata, " +
  "schema_version, source, ip_address, user_agent";

export type BackofficeAuditFilters = Omit<BackofficeAuditListQuery, "limit" | "cursor">;
export type PortalAuditFilters = Omit<PortalAuditListQuery, "limit" | "cursor">;

/**
 * §8.2 mandatory-filter rule for /audit-logs/portal: at least one of
 * memberId, requestId, targetType+targetId, or a BOUNDED time range (from AND
 * to). Re-validated from query params on every page — a cursor encodes sort
 * position only and can never smuggle around this rule.
 */
export function validatePortalFilters(filters: PortalAuditFilters): string | null {
  const hasBoundedRange = Boolean(filters.from) && Boolean(filters.to);
  const hasTargetPair = Boolean(filters.targetType) && Boolean(filters.targetId);
  if (filters.memberId || filters.requestId || hasTargetPair || hasBoundedRange) return null;
  return "portal_filter_required";
}

// PostgREST keyset predicate: (occurred_at, id) < (cursor.occurredAt, cursor.id).
// Cursor fields are pattern-validated by the codec (no quotes/commas/parens),
// so quoting them here is safe.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyKeysetCursor<T extends { or: (f: string) => any }>(query: T, cursor: AuditCursor) {
  return query.or(
    `occurred_at.lt."${cursor.occurredAt}",` +
      `and(occurred_at.eq."${cursor.occurredAt}",id.lt."${cursor.id}")`,
  );
}

// Merged order is (occurred_at DESC, domain ASC, id DESC). Per-table resume
// condition depends on how `rowDomain` compares to the cursor's domain:
// same domain -> plain keyset; row domain sorts AFTER the cursor's at equal
// timestamps ('portal' > 'backoffice') -> include ties; sorts BEFORE -> ties
// were already emitted, resume strictly below the cursor timestamp.
function applyMergedCursor<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  T extends { or: (f: string) => any; lt: (c: string, v: string) => any; lte: (c: string, v: string) => any },
>(query: T, cursor: MergedAuditCursor, rowDomain: AuditDomain) {
  if (cursor.domain === rowDomain) return applyKeysetCursor(query, cursor);
  if (rowDomain > cursor.domain) return query.lte("occurred_at", cursor.occurredAt);
  return query.lt("occurred_at", cursor.occurredAt);
}

function pageEnvelope<T extends AuditLogListItemDto>(
  items: T[],
  limit: number,
  toCursor: (last: T) => AuditCursor | MergedAuditCursor,
): { items: T[]; pageInfo: { nextCursor: string | null; hasMore: boolean } } {
  const hasMore = items.length > limit;
  const page = hasMore ? items.slice(0, limit) : items;
  const last = page[page.length - 1];
  return {
    items: page,
    pageInfo: {
      nextCursor: hasMore && last ? encodeAuditCursor(toCursor(last)) : null,
      hasMore,
    },
  };
}

async function runListQuery<Row>(
  table: "portal_audit_logs" | "backoffice_audit_logs",
  columns: string,
  limit: number,
  cursor: AuditCursor | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyFilters: (query: any) => any,
): Promise<Row[]> {
  const db = getSupabase();
  let query = applyFilters(db.from(table).select(columns));
  if (cursor) query = applyKeysetCursor(query, cursor);
  const { data, error } = await query
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (error) throw new Error(`audit read failed (${table}): ${error.message ?? error}`);
  return (data ?? []) as Row[];
}

export async function listBackofficeAuditLogs(
  filters: BackofficeAuditFilters,
  limit: number,
  cursor?: AuditCursor,
): Promise<AuditLogListResponse> {
  const rows = await runListQuery<BackofficeAuditReadRow>(
    "backoffice_audit_logs",
    BACKOFFICE_READ_COLUMNS,
    limit,
    cursor,
    (query) => {
      if (filters.memberId) query = query.eq("target_member_id", filters.memberId);
      if (filters.actorUserId) query = query.eq("actor_user_id_snapshot", filters.actorUserId);
      if (filters.actorEmail) query = query.eq("actor_email", filters.actorEmail);
      return applyCommonFilters(query, filters);
    },
  );
  return pageEnvelope(rows.map(mapBackofficeListItem), limit, (last) => ({
    occurredAt: last.occurredAt,
    id: last.id,
  }));
}

export async function listPortalAuditLogs(
  filters: PortalAuditFilters,
  limit: number,
  cursor?: AuditCursor,
): Promise<AuditLogListResponse> {
  const rows = await runListQuery<PortalAuditReadRow>(
    "portal_audit_logs",
    PORTAL_READ_COLUMNS,
    limit,
    cursor,
    (query) => {
      if (filters.memberId) query = query.eq("member_id_snapshot", filters.memberId);
      if (filters.targetType) query = query.eq("target_type", filters.targetType);
      if (filters.targetId) query = query.eq("target_id", filters.targetId);
      return applyCommonFilters(query, filters);
    },
  );
  return pageEnvelope(rows.map(mapPortalListItem), limit, (last) => ({
    occurredAt: last.occurredAt,
    id: last.id,
  }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyCommonFilters(query: any, filters: BackofficeAuditFilters | PortalAuditFilters) {
  if (filters.action) query = query.eq("action", filters.action);
  if (filters.category) query = query.eq("category", filters.category);
  if (filters.outcome) query = query.eq("outcome", filters.outcome);
  if (filters.requestId) query = query.eq("request_id", filters.requestId);
  if (filters.from) query = query.gte("occurred_at", filters.from);
  if (filters.to) query = query.lte("occurred_at", filters.to);
  return query;
}

// Merged order comparator over raw DB timestamp strings (never Date — µs
// precision). Postgres emits a uniform ISO format per connection, so plain
// string comparison is order-preserving.
function compareMerged(a: MergedAuditLogItemDto, b: MergedAuditLogItemDto): number {
  if (a.occurredAt !== b.occurredAt) return a.occurredAt < b.occurredAt ? 1 : -1;
  if (a.domain !== b.domain) return a.domain < b.domain ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

/**
 * Merged Portal+Backoffice support timeline for one member (§8.2
 * /audit-logs/members/:memberId): portal rows via member_id_snapshot,
 * backoffice rows via target_member_id (supabase_user denial rows carry no
 * target_member_id and are structurally absent). K-way merge on
 * (occurredAt DESC, domain ASC, id DESC) with limit+1 over-fetch per domain.
 */
export async function listMemberAuditTimeline(
  memberId: string,
  limit: number,
  cursor?: MergedAuditCursor,
): Promise<MergedAuditLogListResponse> {
  const db = getSupabase();
  let portalQuery = db
    .from("portal_audit_logs")
    .select(PORTAL_READ_COLUMNS)
    .eq("member_id_snapshot", memberId);
  let backofficeQuery = db
    .from("backoffice_audit_logs")
    .select(BACKOFFICE_READ_COLUMNS)
    .eq("target_member_id", memberId);
  if (cursor) {
    portalQuery = applyMergedCursor(portalQuery, cursor, "portal");
    backofficeQuery = applyMergedCursor(backofficeQuery, cursor, "backoffice");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const finalize = (query: any) =>
    query
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);

  const [portalResult, backofficeResult] = await Promise.all([
    finalize(portalQuery),
    finalize(backofficeQuery),
  ]);
  if (portalResult.error) {
    throw new Error(`audit read failed (portal_audit_logs): ${portalResult.error.message}`);
  }
  if (backofficeResult.error) {
    throw new Error(
      `audit read failed (backoffice_audit_logs): ${backofficeResult.error.message}`,
    );
  }

  const merged = [
    ...((portalResult.data ?? []) as PortalAuditReadRow[]).map(mapPortalMergedItem),
    ...((backofficeResult.data ?? []) as BackofficeAuditReadRow[]).map(mapBackofficeMergedItem),
  ].sort(compareMerged);

  return pageEnvelope(merged, limit, (last) => ({
    occurredAt: last.occurredAt,
    domain: last.domain,
    id: last.id,
  }));
}

/** Single-record lookup on the domain's own table; cross-domain ids naturally 404. */
export async function getAuditLogDetail(
  domain: AuditDomain,
  id: string,
): Promise<AuditLogDetailDto | null> {
  const db = getSupabase();
  const table = domain === "portal" ? "portal_audit_logs" : "backoffice_audit_logs";
  const columns = domain === "portal" ? PORTAL_READ_COLUMNS : BACKOFFICE_READ_COLUMNS;
  const { data, error } = await db.from(table).select(columns).eq("id", id).maybeSingle();
  if (error) throw new Error(`audit read failed (${table}): ${error.message}`);
  if (!data) return null;
  return domain === "portal"
    ? mapPortalDetail(data as unknown as PortalAuditReadRow)
    : mapBackofficeDetail(data as unknown as BackofficeAuditReadRow);
}
