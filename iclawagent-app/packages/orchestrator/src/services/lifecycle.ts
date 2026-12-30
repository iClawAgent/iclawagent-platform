import type {
  InstanceRow,
  InstanceStatus,
  MemberRow,
  FlyMachineConfig,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getSupabase, getRedis, getEnv } from "../env.js";
import { FlyMachinesClient } from "../clients/fly-machines.js";
import { FlyVolumesClient } from "../clients/fly-volumes.js";
import * as sidecarClient from "../clients/sidecar.js";
import { OPENCLAW_GATEWAY_BOOTSTRAP_CMD, FLY_SIDECAR_CMD } from "../lib/bootstrap-cmd.js";
import { getProvisioner, FlyProvisioner } from "../providers/index.js";
import {
  syncStoredByokKeyToSidecar,
  toSidecarKeyTarget,
} from "./sidecar-key.js";

export function patchLegacySidecarCommand(
  processes: NonNullable<FlyMachineConfig["processes"]> = [],
  opts: {
    memberId: string;
  },
): {
  patched: boolean;
  processes: NonNullable<FlyMachineConfig["processes"]>;
} {
  const openclawTargetCmd = [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD];
  // Desired sidecar command: sh -lc wrapper with state-root prep + exec bun
  const sidecarTargetCmd = [...FLY_SIDECAR_CMD];
  // Legacy bare-bun shape (pre-state-root-unification)
  const legacyBareCmd = [
    "/usr/local/bin/bun",
    "run",
    "/opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts",
  ];
  let patched = false;
  const next = processes.map((proc, index) => {
    const isSidecar =
      proc.name === "sidecar" || Boolean(proc.env?.SIDECAR_ADMIN_TOKEN);
    const isLikelyOpenclaw = proc.name === "openclaw" || (!isSidecar && index === 0);
    if (isLikelyOpenclaw) {
      const cmd = proc.cmd ?? [];
      const isTargetCmd =
        cmd.length === openclawTargetCmd.length &&
        cmd.every((part, i) => part === openclawTargetCmd[i]);
      if (!isTargetCmd) {
        patched = true;
        return {
          ...proc,
          name: proc.name ?? "openclaw",
          cmd: openclawTargetCmd,
        };
      }
      return proc;
    }
    if (!isSidecar) {
      return proc;
    }
    const currentCmd = proc.cmd ?? [];
    const isAlreadyTarget =
      currentCmd.length === sidecarTargetCmd.length &&
      currentCmd.every((part, i) => part === sidecarTargetCmd[i]);
    const isLegacyBare =
      currentCmd.length === legacyBareCmd.length &&
      currentCmd.every((part, i) => part === legacyBareCmd[i]);
    const currentEnv = proc.env ?? {};
    const nextEnv = {
      ...currentEnv,
      MEMBER_ID: currentEnv.MEMBER_ID ?? opts.memberId,
      LLM_API_KEY: currentEnv.LLM_API_KEY ?? "proxy-managed",
    };
    const envPatched =
      nextEnv.MEMBER_ID !== currentEnv.MEMBER_ID ||
      nextEnv.LLM_API_KEY !== currentEnv.LLM_API_KEY;
    if (isAlreadyTarget && !envPatched) {
      return proc;
    }
    if (!isAlreadyTarget && !isLegacyBare && !envPatched) {
      // Unknown command shape and no env diff — leave untouched
      return proc;
    }
    patched = true;
    return {
      ...proc,
      cmd: sidecarTargetCmd,
      env: nextEnv,
    };
  });
  return { patched, processes: next };
}

function resolveResourceId(inst: InstanceRow): string {
  if ((inst.provider ?? "flyio") === "zeabur") {
    if (!inst.zeabur_service_id) throw new Error(`Zeabur instance ${inst.id} missing zeabur_service_id`);
    return inst.zeabur_service_id;
  }
  if (!inst.fly_machine_id) throw new Error(`Fly instance ${inst.id} missing fly_machine_id`);
  return inst.fly_machine_id;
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
  return data as unknown as InstanceRow;
}

async function updateStatus(
  instanceId: string,
  status: InstanceStatus,
): Promise<void> {
  const db = getSupabase();
  const { error } = await db
    .from("instances")
    .update({ status } as Record<string, unknown>)
    .eq("id", instanceId);
  if (error) throw new Error(`Update status: ${error.message}`);
}

// ─── Stop ────────────────────────────────────────────────────────────────────

export async function stopInstance(instanceId: string): Promise<void> {
  const inst = await getInstance(instanceId);
  if (inst.status === "stopped" || inst.status === "destroyed") return;

  const resourceId = resolveResourceId(inst);
  const provisioner = getProvisioner(inst.provider ?? "flyio", {
    flyAppName: inst.fly_app_name,
    zeaburProjectId: inst.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
  });
  await provisioner.stop(resourceId);
  await updateStatus(instanceId, "stopped");
  console.log(`[lifecycle] Stopped instance ${instanceId} (${inst.provider})`);
}

// ─── Start ───────────────────────────────────────────────────────────────────

export async function startInstance(instanceId: string): Promise<void> {
  const inst = await getInstance(instanceId);
  if (inst.status === "running") return;
  if (inst.status === "destroyed")
    throw new Error("Cannot start a destroyed instance");

  const resourceId = resolveResourceId(inst);
  const provisioner = getProvisioner(inst.provider ?? "flyio", {
    flyAppName: inst.fly_app_name,
    zeaburProjectId: inst.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
  });

  if ((inst.provider ?? "flyio") === "flyio" && inst.fly_machine_id) {
    // Fly-specific: patch legacy sidecar command before starting
    const machines = new FlyMachinesClient(inst.fly_app_name);
    const machine = await machines.get(inst.fly_machine_id);
    const { patched, processes } = patchLegacySidecarCommand(
      machine.config.processes,
      { memberId: inst.member_id },
    );
    if (patched) {
      await machines.update(inst.fly_machine_id, { processes });
      console.log(
        `[lifecycle] Patched legacy sidecar cmd for machine ${inst.fly_machine_id}`,
      );
    }
  }

  await provisioner.start(resourceId);
  await provisioner.waitForReady(resourceId, 60_000);
  await updateStatus(instanceId, "running");
  console.log(`[lifecycle] Started instance ${instanceId} (${inst.provider})`);

  syncStoredByokKey(inst).catch((err) =>
    console.warn("[lifecycle] Stored BYOK key sync failed (non-fatal):", err),
  );
  syncPendingCodexTokens(inst).catch((err) =>
    console.warn("[lifecycle] Pending codex token sync failed (non-fatal):", err),
  );
}

// ─── Destroy ─────────────────────────────────────────────────────────────────

export async function destroyInstance(instanceId: string): Promise<void> {
  const inst = await getInstance(instanceId);
  if (inst.status === "destroyed") return;

  const resourceId = resolveResourceId(inst);
  const providerType = inst.provider ?? "flyio";
  const provisioner = getProvisioner(providerType, {
    flyAppName: inst.fly_app_name,
    zeaburProjectId: inst.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
  });

  if (providerType === "flyio" && inst.fly_machine_id) {
    // Fly.io: stop machine first, then destroy machine + volume separately
    const machines = new FlyMachinesClient(inst.fly_app_name);
    const volumes = new FlyVolumesClient(inst.fly_app_name);

    if (inst.status === "running") {
      try {
        await machines.stop(inst.fly_machine_id);
        await new Promise((r) => setTimeout(r, 3_000));
      } catch {
        // force-continue to destroy
      }
    }

    await machines.destroy(inst.fly_machine_id, true).catch(() => {});
    if (inst.fly_volume_id) {
      await volumes.destroy(inst.fly_volume_id).catch(() => {});
    }
  } else if (providerType === "zeabur") {
    // Zeabur: deleteService handles volume + domain cleanup (soft-delete).
    // Errors must propagate. Silently swallowing here previously caused
    // DB↔Zeabur divergence (INC-2026-05-28): DB flipped to "destroyed" while
    // the Zeabur service kept running, making it invisible to BO/Portal and
    // unreachable by the early-return at line 191 on retry.
    try {
      await provisioner.destroy(resourceId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Idempotent: a service already gone on Zeabur is a successful destroy.
      if (/SERVICE_NOT_FOUND|not found|has been deleted/i.test(msg)) {
        console.log(
          `[lifecycle] Zeabur service ${resourceId} already gone; treating destroy as success (instance=${instanceId})`,
        );
      } else {
        console.error(
          `[lifecycle] Zeabur deleteService failed; aborting destroy to preserve DB↔cloud consistency (instance=${instanceId}, resource=${resourceId}): ${msg}`,
        );
        throw new Error(
          `Zeabur deleteService failed for ${resourceId}: ${msg}`,
        );
      }
    }
  }

  // Clean up Redis routes for this member
  const db = getSupabase();
  const { data: memberData } = await db
    .from("members")
    .select("telegram_user_id, telegram_bot_type")
    .eq("id", inst.member_id)
    .single();

  const member = memberData as Pick<
    MemberRow,
    "telegram_user_id" | "telegram_bot_type"
  > | null;

  if (member?.telegram_user_id) {
    const redis = getRedis();
    if (member.telegram_bot_type === "platform") {
      await redis.del(
        `${REDIS_KEYS.routePlatform}${member.telegram_user_id}`,
      );
    }
  }

  await updateStatus(instanceId, "destroyed");
  console.log(
    `[lifecycle] destroyInstance ok instance=${instanceId} provider=${providerType} resource=${resourceId}`,
  );
}

// ─── Upgrade (rolling image update) ──────────────────────────────────────────

export async function upgradeInstance(
  instanceId: string,
  imageRef: string,
): Promise<void> {
  const inst = await getInstance(instanceId);
  if (inst.status === "destroyed")
    throw new Error("Cannot upgrade a destroyed instance");

  const providerType = inst.provider ?? "flyio";
  // Zeabur can't pull from registry.fly.io; swap to GHCR public mirror
  if (providerType === "zeabur") {
    imageRef = imageRef.replace("registry.fly.io/iclaw-openclaw", "ghcr.io/iclawagent/iclaw-openclaw");
  }
  const resourceId = resolveResourceId(inst);
  const provisioner = getProvisioner(providerType, {
    flyAppName: inst.fly_app_name,
    zeaburProjectId: inst.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
  });

  if (providerType === "flyio" && inst.fly_machine_id) {
    // Fly-specific: patch legacy openclaw process cmd before image update
    const machines = (provisioner as FlyProvisioner).getMachinesClient();
    const current = await machines.get(inst.fly_machine_id);
    const mergedConfig = { ...current.config, image: imageRef };

    if (mergedConfig.processes) {
      const ocProc = mergedConfig.processes.find(
        (p: { cmd?: string[] }) =>
          Array.isArray(p.cmd) && p.cmd[0] === "sh" && p.cmd[1] === "-lc",
      );
      if (ocProc) {
        ocProc.cmd = [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD];
      }
    }

    await machines.update(inst.fly_machine_id, mergedConfig);
    await machines.waitForState(inst.fly_machine_id, "started", 90_000);
  } else {
    await provisioner.updateImage(resourceId, imageRef);
    await provisioner.waitForReady(resourceId, 90_000);
  }

  const db = getSupabase();
  await db
    .from("instances")
    .update({
      image_version: imageRef,
      status: "running",
    } as Record<string, unknown>)
    .eq("id", instanceId);

  console.log(`[lifecycle] Upgraded instance ${instanceId} to ${imageRef} (${providerType})`);

  syncStoredByokKey(inst).catch((err) =>
    console.warn("[lifecycle] Post-upgrade BYOK key sync failed (non-fatal):", err),
  );
  syncPendingCodexTokens(inst).catch((err) =>
    console.warn("[lifecycle] Post-upgrade codex token sync failed (non-fatal):", err),
  );
}

// ─── Stored BYOK Key Sync ────────────────────────────────────────────────────

async function syncStoredByokKey(inst: InstanceRow): Promise<void> {
  const db = getSupabase();
  const { data } = await db
    .from("member_configs")
    .select("llm_auth_mode, llm_provider")
    .eq("member_id", inst.member_id)
    .single();

  const config = data as
    | {
        llm_auth_mode: string;
        llm_provider: string;
      }
    | null;
  if (config?.llm_auth_mode !== "api_key") {
    return;
  }

  // Use the new multi-provider keyring path (member_llm_credentials table).
  // llm_api_key_enc was dropped in migration 00014; seedLlmKeyringFromDb reads
  // from member_llm_credentials and pushes all provider entries to the sidecar.
  const synced = await syncStoredByokKeyToSidecar(toSidecarKeyTarget(inst), {
    memberId: inst.member_id,
    llmAuthMode: config.llm_auth_mode,
    llmProvider: config.llm_provider,
    llmApiKeyEnc: null,
  });

  if (synced) {
    console.log(`[lifecycle] Synced stored BYOK key for member ${inst.member_id} (${inst.provider ?? "flyio"})`);
  }
}

// ─── Pending Codex Token Sync ─────────────────────────────────────────────────

async function syncPendingCodexTokens(inst: InstanceRow): Promise<void> {
  const redis = getRedis();
  const pendingKey = `${REDIS_KEYS.pendingCodexTokens}${inst.member_id}`;
  const raw = await redis.get<string>(pendingKey);
  if (!raw) return;

  const tokens = typeof raw === "string" ? JSON.parse(raw) : raw;
  const provider = inst.provider ?? "flyio";

  if (provider === "flyio" && inst.fly_machine_id) {
    await sidecarClient.activateCodexOAuth(
      inst.fly_machine_id,
      inst.sidecar_admin_token,
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
      },
      inst.fly_app_name,
    );
  } else if (provider !== "flyio" && inst.zeabur_service_id) {
    const provisioner = getProvisioner(provider, {
      flyAppName: inst.fly_app_name,
      zeaburProjectId: inst.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
    });
    // Use activate-codex-oauth which also writes auth-profiles.json and patches model config
    const oauthPayload = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    };
    const { SERVICE_PORTS } = await import("@iclawagent/shared");
    const b64 = Buffer.from(JSON.stringify(oauthPayload)).toString("base64");
    const url = `http://localhost:${SERVICE_PORTS.sidecar}/admin/activate-codex-oauth`;
    const shellScript =
      `echo '${b64}' | base64 -d | curl -sf -X POST '${url}' ` +
      `-H 'Content-Type: application/json' -H 'X-Admin-Token: ${inst.sidecar_admin_token}' -d @-`;
    const result = await provisioner.exec(inst.zeabur_service_id, ["sh", "-c", shellScript], 30);
    if (result.exitCode !== 0) {
      throw new Error(`activate-codex-oauth exec failed (exit ${result.exitCode}): ${result.stdout}`);
    }
  }

  await redis.del(pendingKey);
  console.log(`[lifecycle] Synced pending codex tokens for member ${inst.member_id} (${provider})`);
}
