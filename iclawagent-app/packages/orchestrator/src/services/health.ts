import type {
  InstanceRow,
  InstanceStatus,
  MachineState,
  OrchestratorHealthResponse,
} from "@iclawagent/shared";
import { SERVICE_PORTS } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { FlyMachinesClient } from "../clients/fly-machines.js";
import { connectWsRpc } from "../clients/ws-rpc.js";
import {
  checkSidecarHealth,
  gatewayStatus as sidecarGatewayStatus,
} from "../clients/sidecar.js";
import { seedLlmKeyringFromDb, toSidecarKeyTarget, getKeyringStatusOnSidecar } from "./sidecar-key.js";
import { withRetry } from "../lib/retry.js";

// In-memory BYOK degraded state: instanceId → whether last re-seed attempt failed.
// Reset to false on a successful re-seed or when the keyring is already populated.
const byokDegradedState = new Map<string, boolean>();

const HEALTH_CHECK_INTERVAL_MS = 60_000;

function mapMachineState(state: MachineState): InstanceStatus {
  switch (state) {
    case "started":
      return "running";
    case "stopped":
      return "stopped";
    case "destroyed":
      return "destroyed";
    default:
      return "error";
  }
}

// ─── Periodic Health Monitor ─────────────────────────────────────────────────

export function startHealthMonitor(): void {
  console.log("[health] Health monitor started");
  setTimeout(checkAllInstances, 30_000);
  setInterval(async () => {
    try {
      await checkAllInstances();
    } catch (err) {
      console.error("[health] Monitor cycle error:", err);
    }
  }, HEALTH_CHECK_INTERVAL_MS);
}

async function checkAllInstances(): Promise<void> {
  const db = getSupabase();
  const { data } = await db
    .from("instances")
    .select("*")
    // Include "error" so recovered machines can self-heal back to running/stopped.
    .in("status", ["running", "stopped", "error"]);

  const instances = (data ?? []) as unknown as InstanceRow[];
  if (!instances.length) return;

  for (const inst of instances) {
    try {
      await checkSingleInstance(inst);
    } catch (err) {
      console.error(`[health] Failed to check ${inst.id}:`, err);
    }
  }
}

async function checkSingleInstance(inst: InstanceRow): Promise<void> {
  const db = getSupabase();
  let mappedStatus: InstanceStatus;

  if ((inst.provider ?? "flyio") === "flyio") {
    if (!inst.fly_machine_id) return;
    const machines = new FlyMachinesClient(inst.fly_app_name);
    try {
      const machine = await machines.get(inst.fly_machine_id);
      mappedStatus = mapMachineState(machine.state);
    } catch {
      await db
        .from("instances")
        .update({ status: "error" } as Record<string, unknown>)
        .eq("id", inst.id);
      console.warn(`[health] Instance ${inst.id}: Fly API unreachable`);
      return;
    }
  } else {
    if (!inst.zeabur_service_id) return;
    const { getProvisioner } = await import("../providers/index.js");
    const provisioner = getProvisioner(inst.provider!, {
      flyAppName: inst.fly_app_name,
      zeaburProjectId: inst.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
    });
    try {
      const status = await provisioner.getStatus(inst.zeabur_service_id);
      if (status === "RUNNING") mappedStatus = "running";
      else if (status === "SUSPENDED") mappedStatus = "stopped";
      else mappedStatus = "error";
    } catch {
      await db
        .from("instances")
        .update({ status: "error" } as Record<string, unknown>)
        .eq("id", inst.id);
      console.warn(`[health] Instance ${inst.id}: Zeabur API unreachable`);
      return;
    }
  }

  if (mappedStatus !== inst.status) {
    await db
      .from("instances")
      .update({ status: mappedStatus } as Record<string, unknown>)
      .eq("id", inst.id);
    console.log(
      `[health] Instance ${inst.id}: ${inst.status} -> ${mappedStatus}`,
    );
  }

  if (mappedStatus !== "running") return;

  let isHealthy = false;

  if ((inst.provider ?? "flyio") === "flyio") {
    let wsHealthy = false;
    try {
      const conn = await connectWsRpc(
        inst.fly_machine_id!,
        inst.gateway_token,
        inst.fly_app_name,
      );
      try {
        await conn.call("health");
        wsHealthy = true;
      } finally {
        conn.close();
      }
    } catch {
      console.warn(`[health] Instance ${inst.id}: WS RPC unhealthy`);
    }

    const sidecarResult = await checkSidecarHealth(
      inst.fly_machine_id!,
      inst.sidecar_admin_token,
      inst.fly_app_name,
    );

    if (wsHealthy && sidecarResult.status === "healthy") {
      isHealthy = true;
    } else {
      console.warn(
        `[health] Instance ${inst.id}: ws=${wsHealthy} sidecar=${sidecarResult.status}`,
      );
    }
  } else {
    const { getProvisioner } = await import("../providers/index.js");
    const provisioner = getProvisioner(inst.provider!, {
      flyAppName: inst.fly_app_name,
      zeaburProjectId: inst.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
    });
    try {
      const result = await provisioner.exec(inst.zeabur_service_id!, ["curl", "-sf", "http://localhost:8080/health"], 10);
      if (result.exitCode === 0) {
        isHealthy = true;
      } else {
        console.warn(`[health] Instance ${inst.id}: Zeabur exec health check failed: ${result.stdout}`);
      }
    } catch (err) {
      console.warn(`[health] Instance ${inst.id}: Zeabur exec health check error:`, err);
    }
  }

  if (isHealthy) {
    await db
      .from("instances")
      .update({
        last_health_at: new Date().toISOString(),
      } as Record<string, unknown>)
      .eq("id", inst.id);
  }

  // ── D-A: Reactive keyring re-seed ──────────────────────────────────────────
  // If the sidecar is healthy and the instance is running, check whether the
  // keyring was wiped by a Zeabur in-process restart. Re-seed from DB when
  // the keyring is empty. Gate: api_key mode only (skip codex_oauth).
  // Both flyio and Zeabur paths first query keyring status; re-seed is skipped
  // when the keyring is already populated to avoid per-tick plaintext key transit.
  if (isHealthy) {
    await maybeReseedKeyring(inst);
  }
}

export async function maybeReseedKeyring(inst: InstanceRow): Promise<void> {
  // Fetch member auth mode + active provider to gate the re-seed.
  const db = getSupabase();
  const { data } = await db
    .from("member_configs")
    .select("llm_auth_mode, llm_provider")
    .eq("member_id", inst.member_id)
    .single();

  const config = data as { llm_auth_mode: string; llm_provider: string } | null;
  if (config?.llm_auth_mode !== "api_key") return;

  const target = toSidecarKeyTarget(inst);

  let status: { entryCount: number; activeProvider: string; activeHasKey: boolean };
  try {
    status = await getKeyringStatusOnSidecar(target);
  } catch (err) {
    // Status check failed (exec/network error, non-JSON stdout, etc.).
    // Hard-skip: do NOT fall back to re-seed — that would transmit plaintext credentials
    // on every tick without knowing whether the keyring needs it.
    // Classify as degraded so the health report surfaces the condition.
    console.warn(`[health] Keyring status check failed for instance ${inst.id}, skipping re-seed:`, err);
    byokDegradedState.set(inst.id, true);
    return;
  }

  if (status.entryCount > 0 && status.activeHasKey) {
    // Keyring populated — clear any prior degraded state.
    byokDegradedState.set(inst.id, false);
    return;
  }

  try {
    const seeded = await withRetry(() => seedLlmKeyringFromDb(target, inst.member_id, config.llm_provider));
    if (seeded) {
      console.log(`[health] Re-seeded keyring for instance ${inst.id} (${inst.provider ?? "flyio"})`);
    }
    byokDegradedState.set(inst.id, false);
  } catch (err) {
    // All retry attempts exhausted — mark as degraded.
    console.warn(`[health] Keyring re-seed failed for instance ${inst.id} (all retries exhausted):`, err);
    byokDegradedState.set(inst.id, true);
  }
}

// ─── On-Demand Health Aggregation (for API) ──────────────────────────────────

/**
 * Probe whether the OpenClaw gateway process is running inside the instance.
 * This is a distinct axis from machine/container liveness (see
 * OrchestratorHealthResponse.gatewayRunning): a running container can still
 * have a dead gateway process. Returns `null` when the probe cannot be reached
 * so callers surface "unknown" instead of a false "stopped".
 */
async function probeGatewayRunning(inst: InstanceRow): Promise<boolean | null> {
  try {
    if ((inst.provider ?? "flyio") === "flyio") {
      if (!inst.fly_machine_id) return null;
      const status = await sidecarGatewayStatus(
        inst.fly_machine_id,
        inst.sidecar_admin_token,
        inst.fly_app_name,
      );
      return status.running;
    }
    if (!inst.zeabur_service_id) return null;
    const { getProvisioner } = await import("../providers/index.js");
    const provisioner = getProvisioner(inst.provider!, {
      flyAppName: inst.fly_app_name,
      zeaburProjectId: inst.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
    });
    const res = await provisioner.exec(
      inst.zeabur_service_id,
      [
        "sh",
        "-c",
        `curl -sS -m 8 http://localhost:${SERVICE_PORTS.sidecar}/admin/gateway/status -H "X-Admin-Token: $SIDECAR_ADMIN_TOKEN"`,
      ],
      15,
    );
    if (res.exitCode !== 0) return null;
    // `curl -sS` still exits 0 on a non-2xx response (e.g. 401), so stdout may
    // be non-JSON error text — JSON.parse then throws and the outer catch maps
    // it to null ("unknown"), which is the intended behavior.
    const parsed = JSON.parse(res.stdout.trim()) as { running?: unknown };
    return typeof parsed.running === "boolean" ? parsed.running : null;
  } catch {
    return null;
  }
}

export async function getHealthReport(): Promise<OrchestratorHealthResponse> {
  const db = getSupabase();
  const { data } = await db
    .from("instances")
    .select("*")
    .in("status", ["running", "stopped", "error"]);

  const instances = (data ?? []) as unknown as InstanceRow[];
  if (!instances.length) return { instances: [] };

  const results: OrchestratorHealthResponse["instances"] = [];

  for (const inst of instances) {
    let machineState: MachineState | null = null;
    let healthy = false;

    try {
      if ((inst.provider ?? "flyio") === "flyio") {
        if (inst.fly_machine_id) {
          const machines = new FlyMachinesClient(inst.fly_app_name);
          const machine = await machines.get(inst.fly_machine_id);
          machineState = machine.state;
          healthy = machine.state === "started";
        }
      } else {
        if (inst.zeabur_service_id) {
          const { getProvisioner } = await import("../providers/index.js");
          const provisioner = getProvisioner(inst.provider!, {
            flyAppName: inst.fly_app_name,
            zeaburProjectId: inst.zeabur_project_id ?? undefined,
            zeaburEnvironmentId: inst.zeabur_environment_id ?? undefined,
          });
          const status = await provisioner.getStatus(inst.zeabur_service_id);
          if (status === "RUNNING") {
            machineState = "started";
            healthy = true;
          } else if (status === "SUSPENDED") {
            machineState = "stopped";
          } else {
            machineState = "destroyed";
          }
        }
      }
    } catch {
      // Machine unreachable
    }

    // Only probe the gateway when the machine is up — a stopped/destroyed
    // machine has no gateway to reach, and probing would waste an exec call.
    const gatewayRunning = healthy ? await probeGatewayRunning(inst) : null;

    const entry: OrchestratorHealthResponse["instances"][number] = {
      id: inst.id,
      memberId: inst.member_id,
      status: inst.status,
      machineState,
      healthy,
      lastHealthAt: inst.last_health_at,
      gatewayRunning,
    };
    const degraded = byokDegradedState.get(inst.id);
    if (degraded === true) {
      entry.byokDegraded = true;
    }
    results.push(entry);
  }

  return { instances: results };
}
