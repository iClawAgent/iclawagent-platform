// ============================================================================
// Audit Log Shared Registry — Read DTOs + keyset cursor codec (Phase 3)
// ============================================================================
// Pure, no service env. camelCase read contracts shared by backoffice-api and
// backoffice-web (and reusable by a future Portal read API). See:
//   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md (§8.2–§8.4)
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

import type { AuditCategory, AuditOutcome } from "./actions.js";

// ----------------------------------------------------------------------------
// Domain
// ----------------------------------------------------------------------------

export type AuditDomain = "portal" | "backoffice";

export const AUDIT_DOMAINS: readonly AuditDomain[] = ["portal", "backoffice"];

export function isAuditDomain(value: string): value is AuditDomain {
  return (AUDIT_DOMAINS as readonly string[]).includes(value);
}

/** Runtime validators for filter query params (types live in actions.ts). */
export const AUDIT_OUTCOME_VALUES: readonly AuditOutcome[] = [
  "success",
  "failure",
  "denied",
  "partial",
];

export const AUDIT_CATEGORY_VALUES: readonly AuditCategory[] = [
  "member",
  "config",
  "instance",
  "telegram",
  "skill",
  "backup",
  "quota",
  "billing",
  "security",
];

export function isAuditOutcome(value: string): value is AuditOutcome {
  return (AUDIT_OUTCOME_VALUES as readonly string[]).includes(value);
}

export function isAuditCategory(value: string): value is AuditCategory {
  return (AUDIT_CATEGORY_VALUES as readonly string[]).includes(value);
}

// ----------------------------------------------------------------------------
// Actor DTO (discriminated on actor_type; D-email exposes emails on the
// admin-only Backoffice surface — never member_email_snapshot)
// ----------------------------------------------------------------------------

export type AuditActorDto =
  | { type: "member"; memberId: string | null; email: string | null }
  | { type: "payment_provider"; memberId: string | null; email: string | null }
  | { type: "admin"; userId: string | null; email: string | null; role: string | null }
  | {
      type: "supabase_user";
      supabaseUserId: string | null;
      email: string | null;
      userId: null;
      role: null;
    }
  | { type: "system"; email: string | null };

/** Derived target reference — the raw `target` JSONB is never exposed. */
export interface AuditTargetDto {
  type: string;
  id: string | null;
}

// ----------------------------------------------------------------------------
// List / merged / detail DTOs
// ----------------------------------------------------------------------------

export interface AuditLogListItemDto {
  id: string;
  /** Raw DB TIMESTAMPTZ string — never round-tripped through Date (µs precision). */
  occurredAt: string;
  requestId: string | null;
  action: string;
  category: string;
  outcome: AuditOutcome;
  summary: string;
  actor: AuditActorDto;
  target: AuditTargetDto;
  changedFields: string[];
}

export interface MergedAuditLogItemDto extends AuditLogListItemDto {
  domain: AuditDomain;
  targetMemberId?: string | null;
}

export interface AuditLogDetailDto extends AuditLogListItemDto {
  domain: AuditDomain;
  createdAt: string;
  sessionId: string | null;
  targetMemberId: string | null;
  /** Write-time sanitized changes; secret_state markers pass through unchanged. */
  changes: Record<string, unknown>;
  /** Already filtered through pickVisibleMetadata for the serving surface. */
  metadata: Record<string, unknown>;
  schemaVersion: number;
  source: string;
  /** Present only when flagged visible in METADATA_VISIBILITY (hidden by default). */
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface AuditLogPageInfo {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface AuditLogListResponse {
  items: AuditLogListItemDto[];
  pageInfo: AuditLogPageInfo;
}

export interface MergedAuditLogListResponse {
  items: MergedAuditLogItemDto[];
  pageInfo: AuditLogPageInfo;
}

// ----------------------------------------------------------------------------
// Wire query types (backoffice-web -> backoffice-api)
// ----------------------------------------------------------------------------

export interface AuditListQueryBase {
  limit?: number;
  cursor?: string;
  action?: string;
  category?: AuditCategory;
  outcome?: AuditOutcome;
  requestId?: string;
  /** Inclusive ISO lower bound on occurred_at. */
  from?: string;
  /** Inclusive ISO upper bound on occurred_at. */
  to?: string;
}

export interface BackofficeAuditListQuery extends AuditListQueryBase {
  /** Filters on target_member_id. */
  memberId?: string;
  actorUserId?: string;
  actorEmail?: string;
}

/**
 * §8.2: /audit-logs/portal requires an explicit filter — memberId, requestId,
 * targetType+targetId, or a bounded from+to range — or the API returns 400.
 */
export interface PortalAuditListQuery extends AuditListQueryBase {
  /** Filters on member_id_snapshot. */
  memberId?: string;
  targetType?: string;
  targetId?: string;
}

// ----------------------------------------------------------------------------
// Limit clamp
// ----------------------------------------------------------------------------

export const AUDIT_LIST_DEFAULT_LIMIT = 50;
export const AUDIT_LIST_MAX_LIMIT = 200;

/** Clamp a raw `limit` query value: default 50; 0/negative/NaN ⇒ default; max 200. */
export function clampAuditLimit(raw: string | number | null | undefined): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return AUDIT_LIST_DEFAULT_LIMIT;
  return Math.min(Math.floor(n), AUDIT_LIST_MAX_LIMIT);
}

// ----------------------------------------------------------------------------
// Keyset cursor codec — base64url(JSON)
// ----------------------------------------------------------------------------
// `occurredAt` is carried as the RAW DB string and must never be reparsed via
// Date (TIMESTAMPTZ is microsecond precision; JS Date is millisecond, which
// would skip/duplicate rows at millisecond ties). The value patterns below
// double as injection guards: cursor fields are interpolated into PostgREST
// `.or()` filter strings by the read service, so they must never contain
// quotes, commas, or parentheses.

export interface AuditCursor {
  occurredAt: string;
  id: string;
}

export interface MergedAuditCursor extends AuditCursor {
  domain: AuditDomain;
}

export type AuditCursorDecodeResult<T> =
  | { ok: true; cursor: T }
  | { ok: false; error: "malformed_cursor" };

const MALFORMED: { ok: false; error: "malformed_cursor" } = {
  ok: false,
  error: "malformed_cursor",
};

/** Raw TIMESTAMPTZ text: digits/T/space/colon/dot/plus/minus/Z only. */
const OCCURRED_AT_PATTERN = /^[0-9][0-9T:+.Z\- ]{9,40}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toBase64Url(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | null {
  try {
    return atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
}

function isValidCursorCore(occurredAt: unknown, id: unknown): boolean {
  return (
    typeof occurredAt === "string" &&
    OCCURRED_AT_PATTERN.test(occurredAt) &&
    typeof id === "string" &&
    UUID_PATTERN.test(id)
  );
}

export function encodeAuditCursor(cursor: AuditCursor | MergedAuditCursor): string {
  return toBase64Url(JSON.stringify(cursor));
}

function parseCursorJson(raw: string): Record<string, unknown> | null {
  const json = fromBase64Url(raw);
  if (json === null) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Decode a single-domain cursor. Malformed input ⇒ typed error (handlers render 400, never 500). */
export function decodeAuditCursor(raw: string): AuditCursorDecodeResult<AuditCursor> {
  const parsed = parseCursorJson(raw);
  if (!parsed || !isValidCursorCore(parsed.occurredAt, parsed.id)) return MALFORMED;
  return {
    ok: true,
    cursor: { occurredAt: parsed.occurredAt as string, id: parsed.id as string },
  };
}

/** Decode a merged (cross-domain) cursor — also validates `domain`. */
export function decodeMergedAuditCursor(
  raw: string,
): AuditCursorDecodeResult<MergedAuditCursor> {
  const parsed = parseCursorJson(raw);
  if (
    !parsed ||
    !isValidCursorCore(parsed.occurredAt, parsed.id) ||
    typeof parsed.domain !== "string" ||
    !isAuditDomain(parsed.domain)
  ) {
    return MALFORMED;
  }
  return {
    ok: true,
    cursor: {
      occurredAt: parsed.occurredAt as string,
      id: parsed.id as string,
      domain: parsed.domain,
    },
  };
}
