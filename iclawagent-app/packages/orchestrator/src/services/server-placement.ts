import { ZEABUR_SERVER_POOL } from "@iclawagent/shared";
import type { ZeaburServerRow, ZeaburServerLoadRow } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { InstanceAlreadyExistsError } from "./errors.js";

// ============================================================================
// Error Types
// ============================================================================

export class PlacementPoolExhaustedError extends Error {
  readonly code = "PLACEMENT_POOL_EXHAUSTED";
  constructor(serverCode: string) {
    super(`Zeabur placement pool exhausted for code: ${serverCode}`);
  }
}

export class UnknownPlacementError extends Error {
  readonly code = "UNKNOWN_PLACEMENT_CODE";
  constructor(serverCode: string) {
    super(`Unknown placement code: ${serverCode}`);
  }
}

// ============================================================================
// Types
// ============================================================================

export interface ChoosePlacementInput {
  preferredCode: string;
}

export interface ChoosePlacementResult {
  serverId: string;
  serverCode: string;
  projectId: string;
  environmentId: string;
}

// Phase 2: Reservation input (preferred optional, auto-balance supported)
export interface ReservePlacementInput {
  memberId: string;
  preferredCode?: string;
  regionHint?: string;
  allowFallback?: boolean;
}

export interface ReservePlacementResult {
  instanceId: string;
  serverId: string;
  serverCode: string;
  projectId: string;
  environmentId: string;
}

// ============================================================================
// Bootstrap (Seed Upsert)
// ============================================================================

/**
 * Bootstrap the zeabur_servers table from ZEABUR_SERVER_POOL environment.
 * Runs once at orchestrator startup.
 *
 * Rules:
 * 1. If projectId is empty or environmentId is empty → console.warn + skip (no insert)
 * 2. Otherwise perform an RPC call to seed_zeabur_server that uses SQL-level UPSERT
 *    - Only inserts/updates non-secret columns (label, cloud, project_id, environment_id)
 *    - Only updates max_instances when the existing DB value is 0 (the default)
 *    - Never overwrites an existing non-default max_instances or any status
 */
export async function bootstrapServerPool(): Promise<void> {
  const db = getSupabase();

  for (const entry of ZEABUR_SERVER_POOL) {
    if (!entry.projectId || !entry.environmentId) {
      console.warn(
        `[server-placement] skipping seed entry ${entry.code}: missing projectId/environmentId`,
      );
      continue;
    }

    try {
      // Call RPC function that performs SQL-level upsert with CASE logic
      const { error } = await db.rpc("seed_zeabur_server", {
        p_code: entry.code,
        p_label: entry.label,
        p_cloud: entry.cloud,
        p_project_id: entry.projectId,
        p_environment_id: entry.environmentId,
        p_max_instances: entry.maxInstances,
      });

      if (error) {
        console.error(
          `[server-placement] Failed to upsert server ${entry.code}:`,
          error,
        );
        continue;
      }

      // TODO(audit): emit zeabur_server.seed_upserted
      console.log(`[server-placement] Seeded server: ${entry.code}`);
    } catch (err) {
      console.error(
        `[server-placement] Unexpected error seeding ${entry.code}:`,
        err,
      );
    }
  }
}

// ============================================================================
// Placement Logic (Phase 1 — Preferred + Capacity Only)
// ============================================================================

/**
 * Choose a Zeabur server for provisioning.
 *
 * Phase 1 rules:
 * 1. Require preferredCode (Portal always sends one)
 * 2. Call RPC that opens a DB transaction, SELECT ... FOR UPDATE the zeabur_servers row
 * 3. Verify status='active'
 * 4. Re-query free_slots from zeabur_server_load inside the same transaction
 * 5. If free_slots <= 0 → throw PlacementPoolExhaustedError
 * 6. Else return placement result
 *
 * The FOR UPDATE ensures serialization of concurrent provision attempts
 * targeting the same server. The instance INSERT happens in the same
 * transaction to prevent last-slot race conditions.
 */
export async function choosePlacement(
  input: ChoosePlacementInput,
): Promise<ChoosePlacementResult> {
  const db = getSupabase();
  const { preferredCode } = input;

  // Call RPC which wraps transaction: SELECT...FOR UPDATE then check free_slots
  const { data, error } = await db.rpc("choose_zeabur_placement", {
    preferred_code: preferredCode,
  });

  if (error) {
    // Inspect the error code to distinguish between unknown code and exhaustion
    const errorCode = (error as any).code;
    const errorMessage = error.message || "";

    if (errorCode === "P0002" || errorMessage.includes("not found")) {
      throw new UnknownPlacementError(preferredCode);
    }

    if (errorCode === "23502" || errorMessage.includes("exhausted") || errorMessage.includes("not active")) {
      throw new PlacementPoolExhaustedError(preferredCode);
    }

    // Unknown RPC error: surface it
    throw new Error(`RPC choose_zeabur_placement failed: ${errorMessage}`);
  }

  if (!data || !data[0] || !data[0].id) {
    throw new PlacementPoolExhaustedError(preferredCode);
  }

  const row = data[0];

  // TODO(audit): emit zeabur_placement.chosen
  return {
    serverId: row.id,
    serverCode: row.code,
    projectId: row.project_id,
    environmentId: row.environment_id,
  };
}

// ============================================================================
// Placement Reservation (Phase 2 — Preferred + Auto-Balance)
// ============================================================================

/**
 * Reserve a Zeabur server placement and insert a placeholder instances row
 * in a single transaction. Returns the reserved instance ID for use by
 * provision.ts.
 *
 * Phase 2 rules:
 * 1. If preferredCode provided, try to use it (if active + free)
 * 2. If preferred not viable or not provided, and allowFallback=true,
 *    auto-balance by picking the server with most free_slots,
 *    with regionHint as a tie-break, then code as determinism.
 * 3. If no eligible server, throw PlacementPoolExhaustedError
 *
 * RPC holds FOR UPDATE on zeabur_servers, re-verifies free_slots under lock,
 * and INSERTs instances row (status='provisioning') in the same transaction.
 * The placeholder immediately increments zeabur_server_load.live_instance_count.
 */
export async function reservePlacement(
  input: ReservePlacementInput,
): Promise<ReservePlacementResult> {
  const db = getSupabase();
  const { memberId, preferredCode, regionHint, allowFallback = true } = input;

  // Call RPC which wraps atomic: SELECT...FOR UPDATE then INSERT instances
  const { data, error } = await db.rpc("reserve_zeabur_placement", {
    p_member_id: memberId,
    p_preferred_code: preferredCode ?? null,
    p_region_hint: regionHint ?? null,
    p_allow_fallback: allowFallback,
  });

  if (error) {
    const errorCode = (error as any).code;
    const errorMessage = error.message || "";

    if (errorCode === "P0002" || errorMessage.includes("not found")) {
      throw new UnknownPlacementError(preferredCode || "unknown");
    }

    if (errorCode === "23502" || errorMessage.includes("exhausted") || errorMessage.includes("not active")) {
      throw new PlacementPoolExhaustedError(preferredCode || "*");
    }

    // 23505 = unique_violation: the member already has an active instance row
    // (uq_instances_member constraint). Surface this as InstanceAlreadyExistsError
    // so the caller receives the correct 409 instead of a generic 500.
    if (errorCode === "23505" || errorMessage.includes("uq_instances_member")) {
      throw new InstanceAlreadyExistsError();
    }

    // Unknown RPC error: surface it
    throw new Error(`RPC reserve_zeabur_placement failed: ${errorMessage}`);
  }

  if (!data || !data[0] || !data[0].instance_id) {
    throw new PlacementPoolExhaustedError(preferredCode || "*");
  }

  const row = data[0];

  // TODO(audit): emit zeabur_placement.reserved
  return {
    instanceId: row.instance_id,
    serverId: row.server_id,
    serverCode: row.server_code,
    projectId: row.project_id,
    environmentId: row.environment_id,
  };
}

