import {
  buildOrchestratorUrl,
  getEnvOrThrow,
  type OrchestratorProvisionRequest,
  type OrchestratorProvisionResponse,
  type OrchestratorConfigPatchRequest,
  type OrchestratorQuotaSyncRequest,
  type OrchestratorInstanceResponse,
  type SkillContentInstallResponse,
  type SkillContentRemoveResponse,
  type SkillStatusResponse,
  type SkillUpdateResponse,
  type SkillDepInstallResponse,
  type BirdSkillSetupRequest,
  type BirdSkillSetupResponse,
  type WorkspaceFileListResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceFileWriteResponse,
  type WorkspaceGatewayRestartResponse,
  type OpenclawConfigContentResponse,
  type OpenclawConfigWriteResponse,
  type GatewayStatusResponse,
  type PortalBackupResponse,
  type PortalBackupListResponse,
  type PortalBackupRestoreResponse,
  type PortalPlacement,
  type GogSetupRequest,
  type GogSetupResponse,
  type GogStatusResponse,
  type GogOauthStartRequest,
  type GogOauthStartResponse,
  type GogOauthCompleteRequest,
  type GogOauthCompleteResponse,
  type GogDisconnectRequest,
  type GogDisconnectResponse,
  type OrchestratorPairingSetupCodeResponse,
  type OrchestratorPairingDeviceListResponse,
  type OrchestratorPairingDeviceRevokeResponse,
} from "@iclawagent/shared";

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN")}`,
    "Content-Type": "application/json",
  };
}

async function orchestratorFetch<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 30_000,
): Promise<T> {
  const url = buildOrchestratorUrl(path);

  const res = await fetch(url, {
    ...init,
    headers: { ...headers(), ...init?.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Orchestrator ${res.status}: ${body}`);
  }

  return res.json() as Promise<T>;
}

export async function provisionInstance(
  req: OrchestratorProvisionRequest,
): Promise<OrchestratorProvisionResponse> {
  return orchestratorFetch(
    "/instances",
    { method: "POST", body: JSON.stringify(req) },
    90_000,
  );
}

export async function getInstance(
  id: string,
): Promise<OrchestratorInstanceResponse> {
  return orchestratorFetch(`/instances/${id}`);
}

export async function listInstances(
  memberId: string,
): Promise<OrchestratorInstanceResponse[]> {
  return orchestratorFetch(`/instances?memberId=${memberId}`);
}

export async function stopInstance(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}/stop`, { method: "POST" });
}

export async function startInstance(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}/start`, { method: "POST" });
}

export async function destroyInstance(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}`, { method: "DELETE" });
}

export async function patchConfig(
  instanceId: string,
  req: OrchestratorConfigPatchRequest,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/config`, {
    method: "PATCH",
    body: JSON.stringify(req),
  });
}

export async function syncQuota(
  instanceId: string,
  req: OrchestratorQuotaSyncRequest,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/quota`, {
    method: "PATCH",
    body: JSON.stringify(req),
  });
}

export async function rotateKey(
  instanceId: string,
  apiKey: string,
  upstreamUrl?: string,
  provider?: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/rotate-key`, {
    method: "POST",
    body: JSON.stringify({ apiKey, upstreamUrl, provider }),
  });
}

export async function setAuthMode(
  instanceId: string,
  authMode: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/auth-mode`, {
    method: "POST",
    body: JSON.stringify({ authMode }),
  });
}

export async function setProvider(
  instanceId: string,
  provider: string,
  upstreamUrl?: string,
  apiStyle?: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/set-provider`, {
    method: "POST",
    body: JSON.stringify({ provider, upstreamUrl, apiStyle }),
  });
}

export async function setCodexOAuthTokens(
  instanceId: string,
  tokens: { accessToken: string; refreshToken: string; expiresIn: number },
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/codex-oauth`, {
    method: "POST",
    body: JSON.stringify(tokens),
  });
}

export async function clearCodexOAuthTokens(
  instanceId: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${instanceId}/codex-oauth`, {
    method: "DELETE",
  });
}

export async function getCodexOAuthStatus(
  instanceId: string,
): Promise<{ connected: boolean; authMode: string; expiresAt?: string }> {
  return orchestratorFetch(`/instances/${instanceId}/codex-oauth/status`);
}

export async function skillsInstall(
  instanceId: string,
  slug: string,
): Promise<SkillContentInstallResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/install`,
    { method: "POST", body: JSON.stringify({ slug }) },
    135_000,
  );
}

export async function skillsStatus(
  instanceId: string,
): Promise<SkillStatusResponse> {
  return orchestratorFetch(`/instances/${instanceId}/skills/status`);
}

export async function skillsUpdate(
  instanceId: string,
  payload: {
    skillKey: string;
    enabled?: boolean;
    apiKey?: string;
    env?: Record<string, string>;
  },
): Promise<SkillUpdateResponse> {
  return orchestratorFetch(`/instances/${instanceId}/skills/update`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function skillsDepInstall(
  instanceId: string,
  payload: { name: string; installId: string; timeoutMs?: number },
): Promise<SkillDepInstallResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/dep-install`,
    { method: "POST", body: JSON.stringify(payload) },
    135_000,
  );
}

export async function skillsUninstall(
  instanceId: string,
  slug: string,
): Promise<SkillContentRemoveResponse> {
  return orchestratorFetch(`/instances/${instanceId}/skills/uninstall`, {
    method: "DELETE",
    body: JSON.stringify({ slug }),
  });
}

export async function skillsBirdSetup(
  instanceId: string,
  req: BirdSkillSetupRequest,
): Promise<BirdSkillSetupResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/bird/setup`,
    { method: "POST", body: JSON.stringify(req) },
    60_000,
  );
}

/**
 * Activate Codex OAuth on the running instance (native OpenClaw auth).
 * Writes auth-profiles.json and config-patches provider away from sidecar proxy.
 */
export async function activateCodexOAuth(
  instanceId: string,
  tokens: { accessToken: string; refreshToken: string; expiresIn: number },
): Promise<{ ok: boolean }> {
  return orchestratorFetch(
    `/instances/${instanceId}/activate-codex-oauth`,
    { method: "POST", body: JSON.stringify(tokens) },
    60_000,
  );
}

/**
 * Deactivate Codex OAuth on the running instance.
 * Restores sidecar proxy config and clears auth-profiles.json.
 */
export async function deactivateCodexOAuth(
  instanceId: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(
    `/instances/${instanceId}/deactivate-codex-oauth`,
    { method: "POST", body: JSON.stringify({}) },
    60_000,
  );
}

// ---------------------------------------------------------------------------
// Workspace Files
// ---------------------------------------------------------------------------

export async function workspaceFiles(
  instanceId: string,
): Promise<WorkspaceFileListResponse> {
  return orchestratorFetch(`/instances/${instanceId}/workspace/files`);
}

export async function workspaceFileRead(
  instanceId: string,
  filename: string,
): Promise<WorkspaceFileContentResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/workspace/files/${encodeURIComponent(filename)}`,
  );
}

export async function workspaceFileWrite(
  instanceId: string,
  filename: string,
  content: string,
): Promise<WorkspaceFileWriteResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/workspace/files/${encodeURIComponent(filename)}`,
    { method: "PUT", body: JSON.stringify({ content }) },
  );
}

export async function workspaceSkillRead(
  instanceId: string,
  slug: string,
): Promise<WorkspaceFileContentResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/workspace/skills/${encodeURIComponent(slug)}`,
  );
}

export async function workspaceSkillWrite(
  instanceId: string,
  slug: string,
  content: string,
): Promise<WorkspaceFileWriteResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/workspace/skills/${encodeURIComponent(slug)}`,
    { method: "PUT", body: JSON.stringify({ content }) },
  );
}

export async function gatewayRestart(
  instanceId: string,
): Promise<WorkspaceGatewayRestartResponse> {
  return orchestratorFetch(`/instances/${instanceId}/gateway/restart`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

// ---------------------------------------------------------------------------
// OpenClaw Config (openclaw.json)
// ---------------------------------------------------------------------------

export async function configRead(
  instanceId: string,
): Promise<OpenclawConfigContentResponse> {
  return orchestratorFetch(`/instances/${instanceId}/config-raw`);
}

export async function configWrite(
  instanceId: string,
  content: string,
): Promise<OpenclawConfigWriteResponse> {
  return orchestratorFetch(`/instances/${instanceId}/config-raw`, {
    method: "PUT",
    body: JSON.stringify({ content }),
  });
}

// ---------------------------------------------------------------------------
// Gateway Status
// ---------------------------------------------------------------------------

export async function gatewayStatusCheck(
  instanceId: string,
): Promise<GatewayStatusResponse> {
  return orchestratorFetch(`/instances/${instanceId}/gateway/status`);
}

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

export async function createBackup(
  instanceId: string,
  memberId: string,
  plan: string,
  label?: string,
): Promise<PortalBackupResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/backup`,
    {
      method: "POST",
      body: JSON.stringify({ memberId, plan, label }),
    },
    300_000,
  );
}

export async function restoreBackup(
  instanceId: string,
  backupId: string,
  memberId: string,
): Promise<PortalBackupRestoreResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/restore`,
    {
      method: "POST",
      body: JSON.stringify({ backupId, memberId }),
    },
    300_000,
  );
}

export async function listBackups(
  instanceId: string,
  memberId: string,
  plan: string,
): Promise<PortalBackupListResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/backups?memberId=${memberId}&plan=${plan}`,
  );
}

export async function deleteBackup(
  instanceId: string,
  backupId: string,
  memberId: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(
    `/instances/${instanceId}/backups/${backupId}?memberId=${memberId}`,
    { method: "DELETE" },
  );
}

// Phase 2: List available regions for portal region selector
export async function listPortalPlacements(): Promise<PortalPlacement[]> {
  return orchestratorFetch("/zeabur-servers/portal");
}

// ---------------------------------------------------------------------------
// Gog Skill Setup
// ---------------------------------------------------------------------------

export async function gogSetup(
  instanceId: string,
  req: GogSetupRequest,
): Promise<GogSetupResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/gog/setup`,
    { method: "POST", body: JSON.stringify(req) },
    120_000,
  );
}

export async function gogStatus(
  instanceId: string,
): Promise<GogStatusResponse> {
  return orchestratorFetch(`/instances/${instanceId}/skills/gog/status`);
}

export async function gogDisconnect(
  instanceId: string,
  req: GogDisconnectRequest,
): Promise<GogDisconnectResponse> {
  return orchestratorFetch(`/instances/${instanceId}/skills/gog/disconnect`, {
    method: "DELETE",
    body: JSON.stringify(req),
  });
}

export async function gogOauthStart(
  instanceId: string,
  req: GogOauthStartRequest,
): Promise<GogOauthStartResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/gog/oauth/start`,
    { method: "POST", body: JSON.stringify(req) },
    30_000,
  );
}

// ---------------------------------------------------------------------------
// Mobile App Pairing (MAB-0001)
//
// Deliberately separate from `orchestratorFetch`: on failure, callers need the
// orchestrator's structured `{ error: { code } }` body (Error-propagation
// contract), not `orchestratorFetch`'s generic stringified-message Error —
// changing that shared helper's error type would ripple into every other
// caller's `err.message.includes(...)` matching.
// ---------------------------------------------------------------------------

export class OrchestratorPairingError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
    this.name = "OrchestratorPairingError";
  }
}

async function orchestratorPairingFetch<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 40_000,
): Promise<T> {
  const url = buildOrchestratorUrl(path);
  const res = await fetch(url, {
    ...init,
    headers: { ...headers(), ...init?.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const code =
      (body as { error?: { code?: string } })?.error?.code ?? "pairing_failed";
    throw new OrchestratorPairingError(code, res.status);
  }

  return res.json() as Promise<T>;
}

export async function pairingSetupCode(
  instanceId: string,
): Promise<OrchestratorPairingSetupCodeResponse> {
  return orchestratorPairingFetch(`/instances/${instanceId}/pairing/setup-code`, {
    method: "POST",
  });
}

export async function pairingDevices(
  instanceId: string,
): Promise<OrchestratorPairingDeviceListResponse> {
  return orchestratorPairingFetch(`/instances/${instanceId}/pairing/devices`);
}

export async function pairingRevoke(
  instanceId: string,
  deviceId: string,
): Promise<OrchestratorPairingDeviceRevokeResponse> {
  return orchestratorPairingFetch(`/instances/${instanceId}/pairing/revoke`, {
    method: "POST",
    body: JSON.stringify({ deviceId }),
  });
}

export async function gogOauthComplete(
  instanceId: string,
  req: GogOauthCompleteRequest,
): Promise<GogOauthCompleteResponse> {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/gog/oauth/complete`,
    { method: "POST", body: JSON.stringify(req) },
    60_000,
  );
}
