import { clampAuditLimit } from "@iclawagent/shared";
import type {
  AuditLogDetailDto,
  AuditLogListResponse,
  BackofficeMemberListResponse,
  BackofficeWaitlistListResponse,
  MergedAuditLogListResponse,
} from "@iclawagent/shared";
import { ApiError } from "../api";
import { demoAnalytics } from "./fixtures/analytics";
import { demoAuditLogs } from "./fixtures/audit";
import { demoAdmin } from "./fixtures/auth";
import { demoBotBindings, demoDeepLinks } from "./fixtures/bots";
import {
  demoHealth,
  demoInstances,
  demoPairings,
  demoZeaburServers,
} from "./fixtures/instances";
import { demoMemberDetail, demoMembers } from "./fixtures/members";
import { demoWaitlist } from "./fixtures/waitlist";

function pageOf<T>(rows: T[], query: URLSearchParams) {
  const page = Number(query.get("page")) || 1;
  const limit = Number(query.get("limit")) || 20;
  return {
    rows: rows.slice((page - 1) * limit, page * limit),
    total: rows.length,
    page,
    limit,
  };
}

function listMembers(query: URLSearchParams): BackofficeMemberListResponse {
  const email = query.get("email")?.toLowerCase();
  const plan = query.get("plan");
  const status = query.get("status");
  const { rows, ...info } = pageOf(
    demoMembers.filter(
      (m) =>
        (!email || m.email.includes(email)) &&
        (!plan || m.plan === plan) &&
        (!status || m.status === status),
    ),
    query,
  );
  return { members: rows, ...info };
}

function listWaitlist(query: URLSearchParams): BackofficeWaitlistListResponse {
  const status = query.get("status") ?? "all";
  const { rows, ...info } = pageOf(
    demoWaitlist.filter((e) => status === "all" || e.waitlistStatus === status),
    query,
  );
  return { entries: rows, ...info };
}

/** The demo cursor is just the offset of the next row. */
function auditPage<T extends AuditLogDetailDto>(rows: T[], query: URLSearchParams) {
  const start = Number(query.get("cursor")) || 0;
  const end = start + clampAuditLimit(query.get("limit"));
  const hasMore = end < rows.length;
  return {
    items: rows.slice(start, end),
    pageInfo: { nextCursor: hasMore ? String(end) : null, hasMore },
  };
}

function listAudit(
  rows: AuditLogDetailDto[],
  query: URLSearchParams,
): AuditLogListResponse {
  const matches = (key: string, value: string | null) =>
    !query.get(key) || query.get(key) === value;
  const from = Date.parse(query.get("from") ?? "");
  const to = Date.parse(query.get("to") ?? "");
  const filtered = rows.filter((row) => {
    const at = Date.parse(row.occurredAt);
    return (
      matches("memberId", row.targetMemberId) &&
      matches("actorEmail", row.actor.email) &&
      matches("action", row.action) &&
      matches("category", row.category) &&
      matches("outcome", row.outcome) &&
      matches("requestId", row.requestId) &&
      matches("targetType", row.target.type) &&
      matches("targetId", row.target.id) &&
      !(at < from) &&
      !(at > to)
    );
  });
  return auditPage(filtered, query);
}

function memberTimeline(
  memberId: string,
  query: URLSearchParams,
): MergedAuditLogListResponse {
  const rows = [...demoAuditLogs.portal, ...demoAuditLogs.backoffice]
    .filter((row) => row.targetMemberId === memberId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  return auditPage(rows, query);
}

type Resolver = (query: URLSearchParams, id: string) => unknown;

/** First match wins, so fixed paths come before `/:id` patterns. */
const ROUTES: Array<[RegExp, Resolver]> = [
  [/^\/auth\/me$/, () => demoAdmin],
  [/^\/members$/, listMembers],
  [/^\/members\/([^/]+)$/, (_query, id) => demoMemberDetail(id)],
  [/^\/instances$/, () => demoInstances],
  [/^\/instances\/pairings$/, () => ({ rows: demoPairings })],
  [/^\/instances\/health$/, () => demoHealth],
  [/^\/instances\/([^/]+)$/, (_query, id) => demoInstances.find((i) => i.id === id)],
  [/^\/bot-bindings$/, () => demoBotBindings],
  [/^\/bot-bindings\/([^/]+)$/, (_query, id) => demoBotBindings.find((b) => b.id === id)],
  [/^\/deep-links$/, () => demoDeepLinks],
  [/^\/analytics\/overview$/, () => demoAnalytics],
  [/^\/audit-logs\/backoffice$/, (query) => listAudit(demoAuditLogs.backoffice, query)],
  [/^\/audit-logs\/portal$/, (query) => listAudit(demoAuditLogs.portal, query)],
  [/^\/audit-logs\/members\/([^/]+)$/, (query, id) => memberTimeline(id, query)],
  [/^\/audit-logs\/backoffice\/([^/]+)$/, (_query, id) => demoAuditLogs.backoffice.find((r) => r.id === id)],
  [/^\/audit-logs\/portal\/([^/]+)$/, (_query, id) => demoAuditLogs.portal.find((r) => r.id === id)],
  [/^\/waitlist$/, listWaitlist],
  [/^\/zeabur-servers$/, () => demoZeaburServers],
];

/** Stands in for the backoffice API in demo mode. Never touches the network. */
export async function demoRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if ((options.method ?? "GET").toUpperCase() !== "GET") {
    throw new ApiError(403, "demo_disabled");
  }
  const [pathname, search] = path.split("?");
  for (const [pattern, resolve] of ROUTES) {
    const match = pattern.exec(pathname);
    if (!match) continue;
    const result = resolve(new URLSearchParams(search), match[1] ?? "");
    if (result !== undefined) return result as T;
    break;
  }
  throw new ApiError(404, "demo_no_fixture");
}
