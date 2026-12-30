import { Hono } from "hono";
import type { Context } from "hono";
import {
  clampAuditLimit,
  decodeAuditCursor,
  decodeMergedAuditCursor,
  isAuditCategory,
  isAuditDomain,
  isAuditOutcome,
  type AuditCursor,
  type MergedAuditCursor,
} from "@iclawagent/shared";
import {
  getAuditLogDetail,
  listBackofficeAuditLogs,
  listMemberAuditTimeline,
  listPortalAuditLogs,
  validatePortalFilters,
  type BackofficeAuditFilters,
  type PortalAuditFilters,
} from "../services/audit-log-read.js";

/**
 * Backoffice audit READ endpoints (design §8.2). All four are admin-only via
 * the `/audit-logs/*` adminAuthMiddleware mount in index.ts — service-role
 * reads bypass RLS, so that mount is the SOLE access gate.
 *
 * Route order matters: /audit-logs/members/:memberId is registered before
 * /audit-logs/:domain/:id, and the :domain guard hard-rejects anything
 * outside {portal, backoffice}, so `members` is never queried as a domain.
 */
export const auditLogsRouter = new Hono();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Parsed<TCursor> =
  | { ok: true; limit: number; cursor: TCursor | undefined }
  | { ok: false; error: string };

function parsePage(c: Context): Parsed<AuditCursor> {
  const limit = clampAuditLimit(c.req.query("limit"));
  const raw = c.req.query("cursor");
  if (!raw) return { ok: true, limit, cursor: undefined };
  const decoded = decodeAuditCursor(raw);
  if (!decoded.ok) return { ok: false, error: decoded.error };
  return { ok: true, limit, cursor: decoded.cursor };
}

function parseMergedPage(c: Context): Parsed<MergedAuditCursor> {
  const limit = clampAuditLimit(c.req.query("limit"));
  const raw = c.req.query("cursor");
  if (!raw) return { ok: true, limit, cursor: undefined };
  const decoded = decodeMergedAuditCursor(raw);
  if (!decoded.ok) return { ok: false, error: decoded.error };
  return { ok: true, limit, cursor: decoded.cursor };
}

/** Shared filter params; enum values are validated, never passed through raw. */
function parseCommonFilters(
  c: Context,
): { ok: true; filters: BackofficeAuditFilters & PortalAuditFilters } | { ok: false; error: string } {
  const category = c.req.query("category");
  if (category && !isAuditCategory(category)) return { ok: false, error: "invalid_category" };
  const outcome = c.req.query("outcome");
  if (outcome && !isAuditOutcome(outcome)) return { ok: false, error: "invalid_outcome" };
  const from = c.req.query("from");
  const to = c.req.query("to");
  if ((from && Number.isNaN(Date.parse(from))) || (to && Number.isNaN(Date.parse(to)))) {
    return { ok: false, error: "invalid_time_range" };
  }
  return {
    ok: true,
    filters: {
      memberId: c.req.query("memberId"),
      requestId: c.req.query("requestId"),
      action: c.req.query("action"),
      category: category && isAuditCategory(category) ? category : undefined,
      outcome: outcome && isAuditOutcome(outcome) ? outcome : undefined,
      from,
      to,
      actorUserId: c.req.query("actorUserId"),
      actorEmail: c.req.query("actorEmail"),
      targetType: c.req.query("targetType"),
      targetId: c.req.query("targetId"),
    },
  };
}

function handleReadError(c: Context, route: string, err: unknown) {
  console.error(`[backoffice-api] ${route} failed:`, err);
  return c.json({ error: "internal_server_error" }, 500);
}

// ─── GET /audit-logs/backoffice — Operations audit list ───────────────────────

auditLogsRouter.get("/audit-logs/backoffice", async (c) => {
  const page = parsePage(c);
  if (!page.ok) return c.json({ error: page.error }, 400);
  const parsed = parseCommonFilters(c);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  try {
    return c.json(await listBackofficeAuditLogs(parsed.filters, page.limit, page.cursor));
  } catch (err) {
    return handleReadError(c, "GET /audit-logs/backoffice", err);
  }
});

// ─── GET /audit-logs/portal — Portal audit search (mandatory filter) ──────────

auditLogsRouter.get("/audit-logs/portal", async (c) => {
  const page = parsePage(c);
  if (!page.ok) return c.json({ error: page.error }, 400);
  const parsed = parseCommonFilters(c);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const filterError = validatePortalFilters(parsed.filters);
  if (filterError) return c.json({ error: filterError }, 400);
  try {
    return c.json(await listPortalAuditLogs(parsed.filters, page.limit, page.cursor));
  } catch (err) {
    return handleReadError(c, "GET /audit-logs/portal", err);
  }
});

// ─── GET /audit-logs/members/:memberId — Merged support timeline ──────────────

auditLogsRouter.get("/audit-logs/members/:memberId", async (c) => {
  const memberId = c.req.param("memberId");
  if (!UUID_RE.test(memberId)) return c.json({ error: "invalid_member_id" }, 400);
  const page = parseMergedPage(c);
  if (!page.ok) return c.json({ error: page.error }, 400);
  try {
    return c.json(await listMemberAuditTimeline(memberId, page.limit, page.cursor));
  } catch (err) {
    return handleReadError(c, "GET /audit-logs/members/:memberId", err);
  }
});

// ─── GET /audit-logs/:domain/:id — Single record ──────────────────────────────

auditLogsRouter.get("/audit-logs/:domain/:id", async (c) => {
  const domain = c.req.param("domain");
  if (!isAuditDomain(domain)) return c.json({ error: "invalid_domain" }, 400);
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "not_found" }, 404);
  try {
    const detail = await getAuditLogDetail(domain, id);
    if (!detail) return c.json({ error: "not_found" }, 404);
    return c.json(detail);
  } catch (err) {
    return handleReadError(c, "GET /audit-logs/:domain/:id", err);
  }
});
