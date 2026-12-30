import type { InfraProvider, InstanceRow, MemberLlmCredentialRow } from "@iclawagent/shared";
import { LLM_PROVIDER_BASE_URLS, LLM_PROVIDERS, SERVICE_PORTS } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import * as sidecarClient from "../clients/sidecar.js";
import { getProvisioner } from "../providers/index.js";
import { decrypt } from "./crypto.js";

export interface SidecarKeyTarget {
  instanceId: string;
  provider: InfraProvider;
  flyMachineId: string | null;
  zeaburServiceId: string | null;
  flyAppName: string;
  sidecarAdminToken: string;
  zeaburProjectId?: string | null;
  zeaburEnvironmentId?: string | null;
}

export function resolveLlmProviderBaseUrl(provider: string): string {
  const upstreamUrl = LLM_PROVIDER_BASE_URLS[provider];
  if (!upstreamUrl) {
    throw new Error(`Unsupported LLM provider for BYOK sync: ${provider}`);
  }
  return upstreamUrl;
}

export function toSidecarKeyTarget(inst: InstanceRow): SidecarKeyTarget {
  return {
    instanceId: inst.id,
    provider: inst.provider ?? "flyio",
    flyMachineId: inst.fly_machine_id,
    zeaburServiceId: inst.zeabur_service_id,
    flyAppName: inst.fly_app_name,
    sidecarAdminToken: inst.sidecar_admin_token,
    zeaburProjectId: inst.zeabur_project_id,
    zeaburEnvironmentId: inst.zeabur_environment_id,
  };
}

export async function syncStoredByokKeyToSidecar(
  target: SidecarKeyTarget,
  config: {
    memberId: string;
    llmAuthMode: string;
    llmProvider: string;
    llmApiKeyEnc: string | null;
  },
): Promise<boolean> {
  if (config.llmAuthMode === "codex_oauth") {
    return false;
  }

  // Seed the full keyring from member_llm_credentials (new multi-provider table).
  const seeded = await seedLlmKeyringFromDb(target, config.memberId, config.llmProvider);
  if (seeded) return true;

  // Fallback: legacy path — single encrypted key on member_configs (pre-migration).
  // Kept for backward compat during rollout; can be removed after migration settles.
  if (config.llmApiKeyEnc) {
    const apiKey = decrypt(config.llmApiKeyEnc, config.memberId);
    const upstreamUrl = resolveLlmProviderBaseUrl(config.llmProvider);
    await rotateKeyOnSidecar(target, { apiKey, upstreamUrl });
    return true;
  }

  return false;
}

/**
 * Fetch all member_llm_credentials rows, decrypt, and push the full keyring to
 * the sidecar so every provider's key is available for instant switching.
 * Returns true if at least one entry was seeded.
 */
export async function seedLlmKeyringFromDb(
  target: SidecarKeyTarget,
  memberId: string,
  activeProvider: string,
): Promise<boolean> {
  const db = getSupabase();
  const { data, error } = await db
    .from("member_llm_credentials")
    .select("provider, api_key_enc, base_url, openrouter_referer, openrouter_title")
    .eq("member_id", memberId);

  if (error) {
    console.warn(`[sidecar-key] Failed to query member_llm_credentials: ${error.message}`);
    return false;
  }

  const rows = (data ?? []) as unknown as Array<
    Pick<MemberLlmCredentialRow, "provider" | "api_key_enc" | "base_url" | "openrouter_referer" | "openrouter_title">
  >;
  if (rows.length === 0) return false;

  const entries = rows.map((r) => {
    const descriptor = LLM_PROVIDERS[r.provider];
    const entry: {
      provider: string;
      apiKey: string;
      baseUrl?: string;
      apiStyle?: "openai" | "anthropic" | "google-generative-ai";
      requiredAuth?: Record<string, string>;
    } = {
      provider: r.provider,
      apiKey: decrypt(r.api_key_enc, memberId),
      baseUrl: r.base_url ?? descriptor?.baseUrl,
      apiStyle: descriptor?.apiStyle,
    };

    // Build requiredAuth for OpenRouter: columns → env → platform default.
    // NEVER fall back to member display_name (privacy boundary).
    if (r.provider === "openrouter") {
      entry.requiredAuth = {
        "HTTP-Referer": r.openrouter_referer
          ?? process.env.OPENROUTER_HTTP_REFERER
          ?? "https://www.iclawagent.com",
        "X-Title": r.openrouter_title
          ?? process.env.OPENROUTER_TITLE
          ?? "iClawAgent",
      };
    }

    return entry;
  });

  await seedLlmKeyringOnSidecar(target, { entries, activeProvider });
  return true;
}

/**
 * Query the LLM keyring status from the Sidecar, using the correct transport for
 * each provider (6PN fetch for flyio, exec curl for Zeabur).
 * Returns { entryCount, activeProvider, activeHasKey } — no key material.
 */
export async function getKeyringStatusOnSidecar(
  target: SidecarKeyTarget,
): Promise<{ entryCount: number; activeProvider: string; activeHasKey: boolean }> {
  if (target.provider === "flyio") {
    if (!target.flyMachineId) {
      throw new Error(`Cannot get keyring status: instance ${target.instanceId} has no fly_machine_id`);
    }
    return sidecarClient.getKeyringStatus(
      target.flyMachineId,
      target.sidecarAdminToken,
      target.flyAppName,
    );
  }

  if (!target.zeaburServiceId) {
    throw new Error(`Cannot get keyring status: instance ${target.instanceId} has no zeabur_service_id`);
  }

  const provisioner = getProvisioner(target.provider, {
    flyAppName: target.flyAppName,
    zeaburProjectId: target.zeaburProjectId ?? undefined,
    zeaburEnvironmentId: target.zeaburEnvironmentId ?? undefined,
  });
  const url = `http://localhost:${SERVICE_PORTS.sidecar}/admin/llm-keyring/status`;
  // Use sh -c so curl reads the admin token from the container env var rather than
  // interpolating it into exec argv where the Zeabur exec API can see/log it.
  const script = `curl -sf '${url}' -H "X-Admin-Token: $SIDECAR_ADMIN_TOKEN"`;
  const result = await provisioner.exec(
    target.zeaburServiceId,
    ["sh", "-c", script],
    30,
  );
  if (result.exitCode !== 0) {
    throw new Error(`llm-keyring/status exec failed (exit ${result.exitCode}): ${result.stdout}`);
  }
  return JSON.parse(result.stdout) as { entryCount: number; activeProvider: string; activeHasKey: boolean };
}

export async function seedLlmKeyringOnSidecar(
  target: SidecarKeyTarget,
  payload: {
    entries: Array<{
      provider: string;
      apiKey: string;
      baseUrl?: string;
      apiStyle?: "openai" | "anthropic" | "google-generative-ai";
      /** Provider-specific headers to stamp on outbound requests (e.g. HTTP-Referer for OpenRouter). */
      requiredAuth?: Record<string, string>;
    }>;
    activeProvider?: string;
  },
): Promise<void> {
  if (target.provider === "flyio") {
    if (!target.flyMachineId) {
      throw new Error(`Cannot seed keyring: instance ${target.instanceId} has no fly_machine_id`);
    }
    await sidecarClient.seedLlmKeyring(
      target.flyMachineId,
      target.sidecarAdminToken,
      payload,
      target.flyAppName,
    );
    return;
  }

  if (!target.zeaburServiceId) {
    throw new Error(`Cannot seed keyring: instance ${target.instanceId} has no zeabur_service_id`);
  }

  const provisioner = getProvisioner(target.provider, {
    flyAppName: target.flyAppName,
    zeaburProjectId: target.zeaburProjectId ?? undefined,
    zeaburEnvironmentId: target.zeaburEnvironmentId ?? undefined,
  });
  const url = `http://localhost:${SERVICE_PORTS.sidecar}/admin/llm-keyring`;
  // Use sh -c so curl reads the admin token from the container env var rather than
  // interpolating it into exec argv where the Zeabur exec API can see/log it.
  // Payload travels via stdin (-d @-); sh -c inherits the exec stdin.
  const script = `curl -sf -X POST '${url}' -H 'Content-Type: application/json' -H "X-Admin-Token: $SIDECAR_ADMIN_TOKEN" -d @-`;
  const result = await provisioner.exec(
    target.zeaburServiceId,
    ["sh", "-c", script],
    30,
    JSON.stringify(payload),
  );
  if (result.exitCode !== 0) {
    throw new Error(`llm-keyring seed exec failed (exit ${result.exitCode}): ${result.stdout}`);
  }

  console.log(`[sidecar-key] Seeded LLM keyring for instance ${target.instanceId} (${target.provider})`);
}

export async function rotateKeyOnSidecar(
  target: SidecarKeyTarget,
  payload: {
    apiKey: string;
    upstreamUrl?: string;
    provider?: string;
    apiStyle?: "openai" | "anthropic" | "google-generative-ai";
    /** Provider-specific headers to stamp on outbound requests (e.g. HTTP-Referer for OpenRouter). */
    requiredAuth?: Record<string, string>;
  },
): Promise<void> {
  if (target.provider === "flyio") {
    if (!target.flyMachineId) {
      throw new Error(`Cannot rotate key: instance ${target.instanceId} has no fly_machine_id`);
    }
    await sidecarClient.rotateKey(
      target.flyMachineId,
      target.sidecarAdminToken,
      payload,
      target.flyAppName,
    );
    console.log(`[sidecar-key] Rotated key for instance ${target.instanceId} (flyio)`);
    return;
  }

  if (!target.zeaburServiceId) {
    throw new Error(`Cannot rotate key: instance ${target.instanceId} has no zeabur_service_id`);
  }

  const provisioner = getProvisioner(target.provider, {
    flyAppName: target.flyAppName,
    zeaburProjectId: target.zeaburProjectId ?? undefined,
    zeaburEnvironmentId: target.zeaburEnvironmentId ?? undefined,
  });
  const url = `http://localhost:${SERVICE_PORTS.sidecar}/admin/rotate-key`;
  // Use sh -c so curl reads the admin token from the container env var rather than
  // interpolating it into exec argv where the Zeabur exec API can see/log it.
  // Payload travels via stdin (-d @-); sh -c inherits the exec stdin.
  const script = `curl -sf -X POST '${url}' -H 'Content-Type: application/json' -H "X-Admin-Token: $SIDECAR_ADMIN_TOKEN" -d @-`;
  const result = await provisioner.exec(
    target.zeaburServiceId,
    ["sh", "-c", script],
    30,
    JSON.stringify(payload),
  );
  if (result.exitCode !== 0) {
    throw new Error(`rotate-key exec failed (exit ${result.exitCode}): ${result.stdout}`);
  }

  console.log(`[sidecar-key] Rotated key for instance ${target.instanceId} (${target.provider})`);
}

/**
 * Rotate the LLM API key on a running instance's Sidecar.
 * Called when a member updates their API key or switches LLM provider.
 * Zero-downtime: the sidecar hot-swaps the credential.
 * Pass `provider` to update a keyring entry without flipping activeProvider.
 */
export async function rotateApiKey(
  instanceId: string,
  apiKey: string,
  upstreamUrl?: string,
  provider?: string,
): Promise<void> {
  const inst = await getInstance(instanceId);
  if (inst.status !== "running") {
    throw new Error(
      `Cannot rotate key on instance ${instanceId}: status is ${inst.status}`,
    );
  }

  const descriptor = provider ? LLM_PROVIDERS[provider] : undefined;
  const apiStyle = descriptor?.apiStyle satisfies "openai" | "anthropic" | "google-generative-ai" | undefined;

  // Build requiredAuth for OpenRouter: same columns → env → platform-default precedence
  // as seedLlmKeyringFromDb. NEVER fall back to member display_name.
  let requiredAuth: Record<string, string> | undefined;
  if (provider === "openrouter") {
    const db = getSupabase();
    const { data } = await db
      .from("member_llm_credentials")
      .select("openrouter_referer, openrouter_title")
      .eq("member_id", inst.member_id)
      .eq("provider", "openrouter")
      .single();
    const row = data as Pick<MemberLlmCredentialRow, "openrouter_referer" | "openrouter_title"> | null;
    requiredAuth = {
      "HTTP-Referer": row?.openrouter_referer
        ?? process.env.OPENROUTER_HTTP_REFERER
        ?? "https://www.iclawagent.com",
      "X-Title": row?.openrouter_title
        ?? process.env.OPENROUTER_TITLE
        ?? "iClawAgent",
    };
  }

  await rotateKeyOnSidecar(toSidecarKeyTarget(inst), {
    apiKey,
    upstreamUrl,
    provider,
    apiStyle,
    requiredAuth,
  });
}

/**
 * Rotate an OAuth access token (e.g. OpenAI Codex OAuth).
 * Same mechanism as rotateApiKey but the caller provides a fresh access_token
 * obtained from the OAuth refresh flow.
 */
export async function rotateOAuthToken(
  instanceId: string,
  accessToken: string,
): Promise<void> {
  return rotateApiKey(instanceId, accessToken);
}

async function getInstance(instanceId: string): Promise<InstanceRow> {
  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", instanceId)
    .single();
  if (error || !data)
    throw new Error(`Instance not found: ${instanceId}`);
  return data as InstanceRow;
}

