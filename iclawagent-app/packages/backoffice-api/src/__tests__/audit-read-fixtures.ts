/**
 * Shared fixtures + chainable supabase query mock for the audit-logs-*.test.ts
 * suite (not a test file — vitest only picks up *.test.ts).
 */

export interface CapturedCall {
  method: string;
  args: unknown[];
}

export interface QueryMockResult {
  data?: unknown;
  error?: { message: string } | null;
}

/**
 * Minimal supabase-js query builder stand-in: every chain method records its
 * call and returns the builder; awaiting the builder resolves {data, error}
 * (list queries), and maybeSingle() resolves the same shape (detail queries).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createQueryMock(result: QueryMockResult = {}): any {
  const calls: CapturedCall[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = { calls };
  for (const method of ["select", "eq", "gte", "lte", "lt", "or", "order", "limit"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.maybeSingle = (...args: unknown[]) => {
    calls.push({ method: "maybeSingle", args });
    return Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
  };
  builder.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) =>
    Promise.resolve({ data: result.data ?? [], error: result.error ?? null }).then(
      onFulfilled,
      onRejected,
    );
  return builder;
}

export function callsOf(builder: { calls: CapturedCall[] }, method: string): unknown[][] {
  return builder.calls.filter((c: CapturedCall) => c.method === method).map((c) => c.args);
}

export const MEMBER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const ADMIN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const SUPABASE_USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let uuidCounter = 0;
export function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

/** Row as returned by the read SELECT — deliberately ALSO carries the columns
 * the service must never expose (member_email_snapshot, raw target) so tests
 * prove the mapper drops them even if they leaked into a row. */
export function portalRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: nextUuid(),
    occurred_at: "2026-07-09T10:00:00.000001+00:00",
    created_at: "2026-07-09T10:00:00.000001+00:00",
    request_id: "req-portal-1",
    session_id: null,
    actor_type: "member",
    actor_member_id: MEMBER_ID,
    actor_email: "member@example.com",
    member_id: MEMBER_ID,
    member_id_snapshot: MEMBER_ID,
    member_email_snapshot: "pii-snapshot@example.com",
    action: "portal.telegram.byob_setup",
    category: "telegram",
    outcome: "success",
    target_type: "member_telegram_bots",
    target_id: "byob-1",
    target: { leaked_raw_target: true },
    changed_fields: ["status", "bot_username", "bot_token"],
    changes: {
      bot_username: { before: null, after: "my_custom_bot" },
      bot_token: { before: "absent", after: "present", redacted: true },
    },
    metadata: {},
    schema_version: 1,
    source: "portal-api",
    ip_address: null,
    user_agent: "member-agent/1.0",
    ...overrides,
  };
}

export function backofficeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: nextUuid(),
    occurred_at: "2026-07-09T10:00:00.000001+00:00",
    created_at: "2026-07-09T10:00:00.000001+00:00",
    request_id: "req-bo-1",
    session_id: null,
    actor_type: "admin",
    actor_user_id: ADMIN_ID,
    actor_user_id_snapshot: ADMIN_ID,
    actor_supabase_user_id: null,
    actor_email: "admin@example.com",
    actor_role: "admin",
    target_member_id: MEMBER_ID,
    action: "backoffice.member.update_status",
    category: "member",
    outcome: "success",
    target_type: "member",
    target_id: MEMBER_ID,
    target: { leaked_raw_target: true },
    changed_fields: ["status"],
    changes: { status: { before: "active", after: "disabled" } },
    metadata: {},
    schema_version: 1,
    source: "backoffice-api",
    ip_address: null,
    user_agent: "admin-agent/1.0",
    ...overrides,
  };
}

export function supabaseUserDenialRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return backofficeRow({
    actor_type: "supabase_user",
    actor_user_id: null,
    actor_user_id_snapshot: null,
    actor_supabase_user_id: SUPABASE_USER_ID,
    actor_email: "intruder@example.com",
    actor_role: null,
    target_member_id: null,
    action: "backoffice.auth.denied",
    category: "security",
    outcome: "denied",
    target_type: "route",
    target_id: null,
    target: { method: "PATCH", path: "/members/x" },
    changed_fields: [],
    changes: {},
    metadata: { reason: "forbidden_not_admin" },
    ...overrides,
  });
}
