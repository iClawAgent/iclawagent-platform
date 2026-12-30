import { DEMO_MODE } from "./demo/config";
import { demoRequest } from "./demo/handler";
import { createClient } from "./supabase/client";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://bo-api.iclawagent.com";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  return headers;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (DEMO_MODE) return demoRequest<T>(path, options);

  const headers = await getAuthHeaders();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      (body as Record<string, string>).error ?? "unknown_error",
      (body as Record<string, string>).error,
    );
  }

  return res.json() as Promise<T>;
}

import type {
  BackofficeAuthMeResponse,
  BackofficeMemberListQuery,
  BackofficeMemberListResponse,
  BackofficeMemberDetailResponse,
  BackofficeMemberUpdateRequest,
  BackofficeMemberListItem,
  BackofficeQuotaOverrideRequest,
  BackofficeBotBindingItem,
  BackofficeDeepLinkItem,
  BackofficePairingListResponse,
  BackofficeAnalyticsOverview,
  OrchestratorInstanceResponse,
  OrchestratorHealthResponse,
  QuotaRow,
  BackofficeZeaburServer,
  CreateZeaburServerRequest,
  PatchZeaburServerRequest,
  AuditDomain,
  AuditLogDetailDto,
  AuditLogListResponse,
  BackofficeAuditListQuery,
  MergedAuditLogListResponse,
  PortalAuditListQuery,
  BackofficeWaitlistListQuery,
  BackofficeWaitlistListResponse,
  BackofficeWaitlistApproveResponse,
} from "@iclawagent/shared";

function auditQueryString(
  query: BackofficeAuditListQuery | PortalAuditListQuery | { cursor?: string; limit?: number },
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query) as Array<
    [string, string | number | undefined]
  >) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const api = {
  auth: {
    me: () => request<BackofficeAuthMeResponse>("/auth/me"),
  },

  members: {
    list: (query?: BackofficeMemberListQuery) => {
      const params = new URLSearchParams();
      if (query?.email) params.set("email", query.email);
      if (query?.plan) params.set("plan", query.plan);
      if (query?.status) params.set("status", query.status);
      if (query?.page) params.set("page", String(query.page));
      if (query?.limit) params.set("limit", String(query.limit));
      const qs = params.toString();
      return request<BackofficeMemberListResponse>(
        `/members${qs ? `?${qs}` : ""}`,
      );
    },
    get: (id: string) =>
      request<BackofficeMemberDetailResponse>(`/members/${id}`),
    update: (id: string, body: BackofficeMemberUpdateRequest) =>
      request<BackofficeMemberListItem>(`/members/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    updateQuota: (id: string, body: BackofficeQuotaOverrideRequest) =>
      request<QuotaRow>(`/members/${id}/quota`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },

  instances: {
    list: () => request<OrchestratorInstanceResponse[]>("/instances"),
    pairings: () =>
      request<BackofficePairingListResponse>("/instances/pairings"),
    get: (id: string) =>
      request<OrchestratorInstanceResponse>(`/instances/${id}`),
    health: () => request<OrchestratorHealthResponse>("/instances/health"),
    stop: (id: string) =>
      request<{ ok: boolean }>(`/instances/${id}/stop`, { method: "POST" }),
    destroy: (id: string) =>
      request<{ ok: boolean }>(`/instances/${id}/destroy`, { method: "POST" }),
    upgrade: (id: string, imageRef: string) =>
      request<{ ok: boolean }>(`/instances/${id}/upgrade`, {
        method: "POST",
        body: JSON.stringify({ imageRef }),
      }),
    batchUpgrade: (instanceIds: string[], imageRef: string) =>
      request<{
        results: Array<{ instanceId: string; ok: boolean; error?: string }>;
      }>("/instances/batch-upgrade", {
        method: "POST",
        body: JSON.stringify({ instanceIds, imageRef }),
      }),
  },

  bots: {
    listBindings: () => request<BackofficeBotBindingItem[]>("/bot-bindings"),
    getBinding: (id: string) =>
      request<BackofficeBotBindingItem>(`/bot-bindings/${id}`),
    revokeBinding: (id: string) =>
      request<{ ok: boolean }>(`/bot-bindings/${id}/revoke`, {
        method: "POST",
      }),
    listDeepLinks: () => request<BackofficeDeepLinkItem[]>("/deep-links"),
  },

  analytics: {
    overview: () =>
      request<BackofficeAnalyticsOverview>("/analytics/overview"),
  },

  auditLogs: {
    backoffice: (query: BackofficeAuditListQuery = {}) =>
      request<AuditLogListResponse>(
        `/audit-logs/backoffice${auditQueryString(query)}`,
      ),
    portal: (query: PortalAuditListQuery) =>
      request<AuditLogListResponse>(
        `/audit-logs/portal${auditQueryString(query)}`,
      ),
    memberTimeline: (
      memberId: string,
      opts: { cursor?: string; limit?: number } = {},
    ) =>
      request<MergedAuditLogListResponse>(
        `/audit-logs/members/${memberId}${auditQueryString(opts)}`,
      ),
    detail: (domain: AuditDomain, id: string) =>
      request<AuditLogDetailDto>(`/audit-logs/${domain}/${id}`),
  },

  waitlist: {
    list: (query?: BackofficeWaitlistListQuery) => {
      const params = new URLSearchParams();
      if (query?.status) params.set("status", query.status);
      if (query?.page) params.set("page", String(query.page));
      if (query?.limit) params.set("limit", String(query.limit));
      const qs = params.toString();
      return request<BackofficeWaitlistListResponse>(
        `/waitlist${qs ? `?${qs}` : ""}`,
      );
    },
    approve: (memberIds: string[]) =>
      request<BackofficeWaitlistApproveResponse>("/waitlist/approve", {
        method: "POST",
        body: JSON.stringify({ memberIds }),
      }),
  },

  zeaburServers: {
    list: () => request<BackofficeZeaburServer[]>("/zeabur-servers"),
    create: (body: CreateZeaburServerRequest) =>
      request<BackofficeZeaburServer>("/zeabur-servers", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    patch: (id: string, body: PatchZeaburServerRequest) =>
      request<BackofficeZeaburServer>(`/zeabur-servers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    retire: (id: string) =>
      request<{ ok: boolean }>(`/zeabur-servers/${id}/retire`, {
        method: "POST",
      }),
  },
};
