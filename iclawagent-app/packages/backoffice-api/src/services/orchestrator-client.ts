import {
  buildOrchestratorUrl,
  getEnvOrThrow,
  type OrchestratorInstanceResponse,
  type OrchestratorHealthResponse,
  type BackofficeZeaburServer,
  type CreateZeaburServerRequest,
  type PatchZeaburServerRequest,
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
): Promise<T> {
  const url = buildOrchestratorUrl(path);

  const { signal, ...restInit } = init ?? {};
  const res = await fetch(url, {
    ...restInit,
    headers: { ...headers(), ...(restInit.headers as Record<string, string>) },
    signal: signal ?? AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Orchestrator ${res.status}: ${body}`);
  }

  return res.json() as Promise<T>;
}

export async function listAllInstances(): Promise<
  OrchestratorInstanceResponse[]
> {
  return orchestratorFetch("/instances");
}

export async function getInstance(
  id: string,
): Promise<OrchestratorInstanceResponse> {
  return orchestratorFetch(`/instances/${id}`);
}

export async function getHealthReport(): Promise<OrchestratorHealthResponse> {
  return orchestratorFetch("/instances/health");
}

export async function stopInstance(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}/stop`, { method: "POST" });
}

export async function destroyInstance(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}`, { method: "DELETE" });
}

export async function upgradeInstance(
  id: string,
  imageRef: string,
): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/instances/${id}/upgrade`, {
    method: "POST",
    body: JSON.stringify({ imageRef }),
    signal: AbortSignal.timeout(100_000),
  });
}

// Phase 2: Zeabur servers management
export async function listZeaburServers(): Promise<BackofficeZeaburServer[]> {
  return orchestratorFetch("/zeabur-servers");
}

export async function createZeaburServer(
  req: CreateZeaburServerRequest,
): Promise<BackofficeZeaburServer> {
  return orchestratorFetch("/zeabur-servers", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function patchZeaburServer(
  id: string,
  req: PatchZeaburServerRequest,
): Promise<BackofficeZeaburServer> {
  return orchestratorFetch(`/zeabur-servers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(req),
  });
}

export async function retireZeaburServer(id: string): Promise<{ ok: boolean }> {
  return orchestratorFetch(`/zeabur-servers/${id}/retire`, { method: "POST" });
}
