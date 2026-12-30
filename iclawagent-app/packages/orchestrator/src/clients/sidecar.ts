import { buildSidecarUrl } from "@iclawagent/shared";
import type {
  OrchestratorQuotaSyncRequest,
  HealthStatus,
  WorkspaceFileListResponse,
  WorkspaceFileContentResponse,
  WorkspaceFileWriteResponse,
  WorkspaceGatewayRestartResponse,
  OpenclawConfigContentResponse,
  OpenclawConfigWriteResponse,
  GatewayStatusResponse,
} from "@iclawagent/shared";

const REQUEST_TIMEOUT_MS = 10_000;

function adminHeaders(sidecarAdminToken: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Admin-Token": sidecarAdminToken,
  };
}

/**
 * Rotate LLM API credentials on a running Sidecar via 6PN.
 * Pass `provider` to update a keyring entry for a specific provider without
 * flipping activeProvider. Omit for backward-compat (mutates active provider).
 */
export async function rotateKey(
  machineId: string,
  sidecarAdminToken: string,
  payload: { apiKey: string; upstreamUrl?: string; provider?: string; apiStyle?: "openai" | "anthropic" | "google-generative-ai" },
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/rotate-key`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar rotate-key failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Bulk-seed the LLM keyring on a Sidecar after provision/rebuild.
 * Sends all per-provider credentials so instant provider switching is possible
 * without waiting for individual rotate-key calls.
 */
export async function seedLlmKeyring(
  machineId: string,
  sidecarAdminToken: string,
  payload: {
    entries: Array<{ provider: string; apiKey: string; baseUrl?: string; apiStyle?: "openai" | "anthropic" | "google-generative-ai" }>;
    activeProvider?: string;
  },
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/llm-keyring`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar llm-keyring seed failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Sync quota limits to a running Sidecar via 6PN.
 */
export async function quotaSync(
  machineId: string,
  sidecarAdminToken: string,
  payload: OrchestratorQuotaSyncRequest,
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/quota-sync`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar quota-sync failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Query Sidecar quota status via 6PN.
 */
export async function getQuotaStatus(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/quota-status`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar quota-status failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

/**
 * Set auth mode on a running Sidecar via 6PN.
 */
export async function setAuthMode(
  machineId: string,
  sidecarAdminToken: string,
  authMode: string,
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/set-auth-mode`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ authMode }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar set-auth-mode failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Set LLM provider and upstream URL on a running Sidecar via 6PN.
 */
export async function setProvider(
  machineId: string,
  sidecarAdminToken: string,
  provider: string,
  upstreamUrl?: string,
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/set-provider`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ provider, upstreamUrl }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar set-provider failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Relay a config.patch call to the OpenClaw gateway via the Sidecar.
 * The gateway only binds to IPv4, so the Sidecar (IPv6-capable) bridges the gap.
 */
export async function configPatch(
  machineId: string,
  sidecarAdminToken: string,
  payload: { raw: string; gatewayToken?: string },
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/config-patch`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar config-patch relay failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Forward Codex OAuth tokens to a running Sidecar via 6PN.
 */
export async function setCodexOAuthTokens(
  machineId: string,
  sidecarAdminToken: string,
  payload: { accessToken: string; refreshToken: string; expiresIn: number },
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/codex-oauth-tokens`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar codex-oauth-tokens failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Clear Codex OAuth tokens on a running Sidecar via 6PN.
 */
export async function clearCodexOAuthTokens(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/codex-oauth-tokens`, {
    method: "DELETE",
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar clear-codex-oauth-tokens failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Query Codex OAuth status on a running Sidecar via 6PN.
 */
export async function getCodexOAuthStatus(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<{ connected: boolean; authMode: string; expiresAt?: string }> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/codex-oauth-status`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar codex-oauth-status failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<{
    connected: boolean;
    authMode: string;
    expiresAt?: string;
  }>;
}

/**
 * Activate Codex OAuth on a running Sidecar via 6PN.
 * Writes the openai:default OAuth credential into SQLite auth_profile_store and
 * config-patches the OpenClaw gateway to use the native Codex runtime.
 */
export async function activateCodexOAuth(
  machineId: string,
  sidecarAdminToken: string,
  payload: { accessToken: string; refreshToken: string; expiresIn: number },
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/activate-codex-oauth`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar activate-codex-oauth failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Deactivate Codex OAuth on a running Sidecar via 6PN.
 * Restores OpenAI provider proxy config and clears the openai:default OAuth
 * credential from SQLite auth_profile_store.
 */
export async function deactivateCodexOAuth(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<void> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/deactivate-codex-oauth`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar deactivate-codex-oauth failed: ${res.status} ${await res.text()}`,
    );
  }
}

/**
 * Install a skill from ClawHub on a running Sidecar via 6PN.
 * Uses a longer timeout (130s) because the CLI downloads from the registry.
 */
export async function skillsInstall(
  machineId: string,
  sidecarAdminToken: string,
  slug: string,
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/install`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ slug }),
    signal: AbortSignal.timeout(130_000),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar skills-install failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

export async function skillsStatus(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/status`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar skills-status failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

export async function skillsUpdate(
  machineId: string,
  sidecarAdminToken: string,
  payload: {
    skillKey: string;
    enabled?: boolean;
    apiKey?: string;
    env?: Record<string, string>;
  },
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/update`, {
    method: "PATCH",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar skills-update failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

export async function skillsDepInstall(
  machineId: string,
  sidecarAdminToken: string,
  payload: { name: string; installId: string; timeoutMs?: number },
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/dep-install`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(130_000),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar skills-dep-install failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

export async function skillsUninstall(
  machineId: string,
  sidecarAdminToken: string,
  slug: string,
  appName?: string,
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/uninstall`, {
    method: "DELETE",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ slug }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar skills-uninstall failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Workspace Files
// ---------------------------------------------------------------------------

export async function workspaceFiles(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<WorkspaceFileListResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/workspace/files`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar workspace-files failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceFileListResponse>;
}

export async function workspaceFileRead(
  machineId: string,
  sidecarAdminToken: string,
  filename: string,
  appName?: string,
): Promise<WorkspaceFileContentResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(
    `${base}/admin/workspace/files/${encodeURIComponent(filename)}`,
    {
      headers: adminHeaders(sidecarAdminToken),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(
      `sidecar workspace-file-read failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceFileContentResponse>;
}

export async function workspaceFileWrite(
  machineId: string,
  sidecarAdminToken: string,
  filename: string,
  content: string,
  appName?: string,
): Promise<WorkspaceFileWriteResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(
    `${base}/admin/workspace/files/${encodeURIComponent(filename)}`,
    {
      method: "PUT",
      headers: adminHeaders(sidecarAdminToken),
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(
      `sidecar workspace-file-write failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceFileWriteResponse>;
}

export async function workspaceSkillRead(
  machineId: string,
  sidecarAdminToken: string,
  slug: string,
  appName?: string,
): Promise<WorkspaceFileContentResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(
    `${base}/admin/workspace/skills/${encodeURIComponent(slug)}`,
    {
      headers: adminHeaders(sidecarAdminToken),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(
      `sidecar skill-read failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceFileContentResponse>;
}

export async function workspaceSkillWrite(
  machineId: string,
  sidecarAdminToken: string,
  slug: string,
  content: string,
  appName?: string,
): Promise<WorkspaceFileWriteResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(
    `${base}/admin/workspace/skills/${encodeURIComponent(slug)}`,
    {
      method: "PUT",
      headers: adminHeaders(sidecarAdminToken),
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(
      `sidecar skill-write failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceFileWriteResponse>;
}

export async function gatewayRestart(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<WorkspaceGatewayRestartResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/gateway/restart`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar gateway-restart failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<WorkspaceGatewayRestartResponse>;
}

// ---------------------------------------------------------------------------
// OpenClaw Config (openclaw.json)
// ---------------------------------------------------------------------------

export async function configRead(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<OpenclawConfigContentResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/config`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar config-read failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<OpenclawConfigContentResponse>;
}

export async function configWrite(
  machineId: string,
  sidecarAdminToken: string,
  content: string,
  appName?: string,
): Promise<OpenclawConfigWriteResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/config`, {
    method: "PUT",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ content }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar config-write failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<OpenclawConfigWriteResponse>;
}

// ---------------------------------------------------------------------------
// Gateway Status
// ---------------------------------------------------------------------------

export async function gatewayStatus(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<GatewayStatusResponse> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/gateway/status`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar gateway-status failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<GatewayStatusResponse>;
}

/**
 * Query the LLM keyring status from the Sidecar via 6PN (fly/internal).
 * Returns { entryCount, activeProvider, activeHasKey } — no key material.
 * Used by the health monitor to detect an empty keyring after a Zeabur restart.
 */
export async function getKeyringStatus(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<{ entryCount: number; activeProvider: string; activeHasKey: boolean }> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/llm-keyring/status`, {
    headers: adminHeaders(sidecarAdminToken),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(
      `sidecar keyring-status failed: ${res.status} ${await res.text()}`,
    );
  }
  return res.json() as Promise<{ entryCount: number; activeProvider: string; activeHasKey: boolean }>;
}

/**
 * Check Sidecar health via 6PN.
 */
export async function checkSidecarHealth(
  machineId: string,
  sidecarAdminToken: string,
  appName?: string,
): Promise<HealthStatus> {
  const base = buildSidecarUrl(machineId, appName);
  const start = Date.now();
  try {
    const res = await fetch(`${base}/health`, {
      headers: { "X-Admin-Token": sidecarAdminToken },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        status: "unhealthy",
        latencyMs: Date.now() - start,
        error: `HTTP ${res.status}`,
      };
    }
    return { status: "healthy", latencyMs: Date.now() - start };
  } catch (err) {
    return {
      status: "unhealthy",
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}
