// Relative imports: vitest does not resolve the `@/` alias, and
// `__tests__/api-demo-mode.test.ts` loads this module directly.
import { createClient } from "./supabase/client";
import { ApiError, extractErrorCode } from "./api-error";
import { DEMO_MODE } from "./demo/config";
import { demoRequest } from "./demo/handler";

export { ApiError };

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://api.iclawagent.com";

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
    const code = extractErrorCode(body);
    throw new ApiError(res.status, code, code);
  }

  return res.json() as Promise<T>;
}

// ─── Auth ──────────────────────────────────────────────────────────────────────

import type {
  PortalAuthMeResponse,
  PortalMemberUpdateRequest,
  PortalMemberConfigResponse,
  PortalMemberConfigUpdateRequest,
  LlmCredentialUpsertRequest,
  PortalCheckoutRequest,
  PortalCheckoutResponse,
  PortalSubscriptionResponse,
  PortalInstanceCreateRequest,
  PortalInstanceResponse,
  PortalRegionOptionsResponse,
  PortalTelegramLinkResponse,
  PortalTelegramStatusResponse,
  PortalByobSetupRequest,
  PortalByobSetupResponse,
  DeviceCodeStartResponse,
  DeviceCodePollResponse,
  PortalOnboardingStateResponse,
  SkillContentInstallResponse,
  SkillContentRemoveResponse,
  SkillStatusResponse,
  SkillUpdateResponse,
  SkillDepInstallResponse,
  BirdSkillSetupRequest,
  BirdSkillSetupResponse,
  WorkspaceFileListResponse,
  WorkspaceFileContentResponse,
  WorkspaceFileWriteResponse,
  WorkspaceGatewayRestartResponse,
  OpenclawConfigContentResponse,
  OpenclawConfigWriteResponse,
  GatewayStatusResponse,
  PortalBackupResponse,
  PortalBackupListResponse,
  PortalBackupRestoreResponse,
  PortalPlacement,
  GogSetupRequest,
  GogSetupResponse,
  GogStatusResponse,
  GogOauthStartResponse,
  GogOauthCompleteResponse,
  GogDisconnectResponse,
  PortalPairingCreateRequest,
  PortalPairingCreateResponse,
  PortalPairingStatusResponse,
  PortalPairingDeviceListResponse,
  PortalPairingDeviceRevokeRequest,
  PortalWaitlistApplyResponse,
} from "@iclawagent/shared";

export const api = {
  auth: {
    me: () => request<PortalAuthMeResponse>("/auth/me"),
  },

  members: {
    me: () => request<PortalAuthMeResponse>("/members/me"),
    update: (body: PortalMemberUpdateRequest) =>
      request<PortalAuthMeResponse>("/members/me", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    config: () => request<PortalMemberConfigResponse>("/members/me/config"),
    updateConfig: (body: PortalMemberConfigUpdateRequest) =>
      request<PortalMemberConfigResponse>("/members/me/config", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    upsertLlmCredential: (cred: LlmCredentialUpsertRequest) =>
      request<PortalMemberConfigResponse>("/members/me/config", {
        method: "PATCH",
        body: JSON.stringify({ llmCredentials: cred }),
      }),
    deleteLlmCredential: (provider: string) =>
      request<PortalMemberConfigResponse>("/members/me/config", {
        method: "PATCH",
        body: JSON.stringify({ llmCredentials: { provider, apiKey: null } }),
      }),
    setActiveProvider: (provider: string) =>
      request<PortalMemberConfigResponse>("/members/me/config", {
        method: "PATCH",
        body: JSON.stringify({ llmProvider: provider }),
      }),
  },

  checkout: {
    create: (body: PortalCheckoutRequest) =>
      request<PortalCheckoutResponse>("/checkout", {
        method: "POST",
        body: JSON.stringify(body),
      }),
  },

  subscription: {
    get: () => request<PortalSubscriptionResponse>("/subscription"),
    cancel: () =>
      request<{ ok: boolean }>("/subscription/cancel", { method: "POST" }),
  },

  instances: {
    list: () => request<PortalInstanceResponse[]>("/instances"),
    regions: () => request<PortalRegionOptionsResponse>("/instances/regions"),
    create: (body: PortalInstanceCreateRequest) =>
      request<PortalInstanceResponse>("/instances", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    get: (id: string) => request<PortalInstanceResponse>(`/instances/${id}`),
    stop: (id: string) =>
      request<{ ok: boolean }>(`/instances/${id}/stop`, { method: "POST" }),
    start: (id: string) =>
      request<{ ok: boolean }>(`/instances/${id}/start`, { method: "POST" }),
    destroy: (id: string) =>
      request<{ ok: boolean }>(`/instances/${id}`, { method: "DELETE" }),
  },

  regions: {
    list: () => request<PortalPlacement[]>("/portal/regions"),
  },

  onboarding: {
    state: () => request<PortalOnboardingStateResponse>("/onboarding/state"),
  },

  waitlist: {
    apply: () => request<PortalWaitlistApplyResponse>("/waitlist", { method: "POST" }),
  },

  telegram: {
    link: () =>
      request<PortalTelegramLinkResponse>("/telegram/link", {
        method: "POST",
      }),
    status: () => request<PortalTelegramStatusResponse>("/telegram/status"),
    setupByob: (body: PortalByobSetupRequest) =>
      request<PortalByobSetupResponse>("/telegram/byob", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    removeByob: () =>
      request<{ ok: boolean }>("/telegram/byob", { method: "DELETE" }),
  },

  skills: {
    install: (slug: string) =>
      request<SkillContentInstallResponse>("/skills/install", {
        method: "POST",
        body: JSON.stringify({ slug }),
      }),
    status: () => request<SkillStatusResponse>("/skills/status"),
    update: (payload: {
      skillKey: string;
      enabled?: boolean;
      apiKey?: string;
      env?: Record<string, string>;
    }) =>
      request<SkillUpdateResponse>("/skills/update", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    depInstall: (payload: {
      name: string;
      installId: string;
      timeoutMs?: number;
    }) =>
      request<SkillDepInstallResponse>("/skills/dep-install", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    uninstall: (slug: string) =>
      request<SkillContentRemoveResponse>("/skills/uninstall", {
        method: "DELETE",
        body: JSON.stringify({ slug }),
      }),
    setupBird: (params: {
      authToken: string;
      ct0: string;
    }) =>
      request<BirdSkillSetupResponse>("/skills/bird/setup", {
        method: "POST",
        body: JSON.stringify({
          slug: "bird",
          enabled: true,
          authMode: "cookies",
          authToken: params.authToken,
          ct0: params.ct0,
        } as BirdSkillSetupRequest),
      }),
    gog: {
      setup: (req: GogSetupRequest) =>
        request<GogSetupResponse>("/skills/gog/setup", {
          method: "POST",
          body: JSON.stringify(req),
        }),
      status: () => request<GogStatusResponse>("/skills/gog/status"),
      disconnect: (accountEmail: string) =>
        request<GogDisconnectResponse>("/skills/gog/disconnect", {
          method: "DELETE",
          body: JSON.stringify({ accountEmail }),
        }),
      oauthStart: (accountEmail: string) =>
        request<GogOauthStartResponse>("/skills/gog/oauth/start", {
          method: "POST",
          body: JSON.stringify({ accountEmail }),
        }),
      oauthComplete: (accountEmail: string, redirectUrl: string) =>
        request<GogOauthCompleteResponse>("/skills/gog/oauth/complete", {
          method: "POST",
          body: JSON.stringify({ accountEmail, redirectUrl }),
        }),
    },
  },

  workspace: {
    files: () =>
      request<WorkspaceFileListResponse>("/workspace/files"),
    fileRead: (filename: string) =>
      request<WorkspaceFileContentResponse>(
        `/workspace/files/${encodeURIComponent(filename)}`,
      ),
    fileWrite: (filename: string, content: string) =>
      request<WorkspaceFileWriteResponse>(
        `/workspace/files/${encodeURIComponent(filename)}`,
        {
          method: "PUT",
          body: JSON.stringify({ content }),
        },
      ),
    skillRead: (slug: string) =>
      request<WorkspaceFileContentResponse>(
        `/workspace/skills/${encodeURIComponent(slug)}`,
      ),
    skillWrite: (slug: string, content: string) =>
      request<WorkspaceFileWriteResponse>(
        `/workspace/skills/${encodeURIComponent(slug)}`,
        {
          method: "PUT",
          body: JSON.stringify({ content }),
        },
      ),
    reload: () =>
      request<WorkspaceGatewayRestartResponse>("/workspace/reload", {
        method: "POST",
      }),
    configRead: () =>
      request<OpenclawConfigContentResponse>("/workspace/config"),
    configWrite: (content: string, baseConfigHash: string) =>
      request<OpenclawConfigWriteResponse>("/workspace/config", {
        method: "PUT",
        body: JSON.stringify({ content, baseConfigHash }),
      }),
    gatewayStatus: () =>
      request<GatewayStatusResponse>("/workspace/gateway-status"),
  },

  backups: {
    list: () => request<PortalBackupListResponse>("/backups"),
    create: (label?: string) =>
      request<PortalBackupResponse>("/backups", {
        method: "POST",
        body: JSON.stringify({ label }),
      }),
    get: (id: string) => request<PortalBackupResponse>(`/backups/${id}`),
    delete: (id: string) =>
      request<{ ok: boolean }>(`/backups/${id}`, { method: "DELETE" }),
    restore: (id: string) =>
      request<PortalBackupRestoreResponse>(`/backups/${id}/restore`, {
        method: "POST",
      }),
  },

  mobilePairing: {
    setupCode: (instanceId: string) =>
      request<PortalPairingCreateResponse>("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        body: JSON.stringify({ instanceId } satisfies PortalPairingCreateRequest),
      }),
    status: (params: { instanceId: string; expiresAt: string; baselineNodeIds: string[] }) => {
      const query = new URLSearchParams({
        instanceId: params.instanceId,
        expiresAt: params.expiresAt,
        baselineNodeIds: params.baselineNodeIds.join(","),
      });
      return request<PortalPairingStatusResponse>(
        `/workspace/mobile-pairing/status?${query.toString()}`,
      );
    },
    devices: (instanceId: string) =>
      request<PortalPairingDeviceListResponse>(
        `/workspace/mobile-pairing/devices?instanceId=${encodeURIComponent(instanceId)}`,
      ),
    revoke: (instanceId: string, deviceId: string) =>
      request<{ ok: boolean }>("/workspace/mobile-pairing/revoke", {
        method: "POST",
        body: JSON.stringify({ instanceId, deviceId } satisfies PortalPairingDeviceRevokeRequest),
      }),
  },

  codexOAuth: {
    /** @deprecated Use deviceStart instead — PKCE redirect flow */
    connect: (body: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
    }) =>
      request<{ ok: boolean }>("/members/me/codex-oauth", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    deviceStart: () =>
      request<DeviceCodeStartResponse>(
        "/members/me/codex-oauth/device-start",
        { method: "POST" },
      ),
    devicePoll: () =>
      request<DeviceCodePollResponse>(
        "/members/me/codex-oauth/device-poll",
      ),
    disconnect: () =>
      request<{ ok: boolean }>("/members/me/codex-oauth", {
        method: "DELETE",
      }),
  },
};
