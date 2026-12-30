import type {
  BackofficeZeaburServer,
  CreateZeaburServerRequest,
  PatchZeaburServerRequest,
  PortalPlacement,
  ZeaburServerRow,
  ZeaburServerLoadRow,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";

// ============================================================================
// Business Logic Layer for Zeabur Server Management (Phase 2)
// ============================================================================

/**
 * List all Zeabur servers with live load information for backoffice view.
 */
export async function listServersWithLoad(): Promise<BackofficeZeaburServer[]> {
  const db = getSupabase();

  // Fetch from zeabur_servers table with all columns, then join load info
  const { data: servers, error: serverError } = await db
    .from("zeabur_servers")
    .select("*")
    .order("code", { ascending: true });

  if (serverError) {
    throw new Error(`Failed to list zeabur servers: ${serverError.message}`);
  }

  if (!servers || servers.length === 0) {
    return [];
  }

  // Fetch load info for all servers
  const { data: loads, error: loadError } = await db
    .from("zeabur_server_load")
    .select("*");

  if (loadError) {
    throw new Error(`Failed to fetch server loads: ${loadError.message}`);
  }

  const loadMap = new Map(
    (loads as ZeaburServerLoadRow[] | null)?.map((l) => [l.id, l]) ?? [],
  );

  return (servers as ZeaburServerRow[]).map((row) => {
    const load = loadMap.get(row.id);
    return {
      id: row.id,
      code: row.code,
      label: row.label,
      cloud: row.cloud,
      regionHint: row.region_hint,
      projectId: row.project_id,
      environmentId: row.environment_id,
      zeaburServerId: row.zeabur_server_id,
      maxInstances: row.max_instances,
      status: row.status,
      liveInstanceCount: load?.live_instance_count ?? 0,
      freeSlots: load?.free_slots ?? row.max_instances,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      notes: row.notes,
    };
  });
}

/**
 * Create a new Zeabur server. Validates code format and uniqueness.
 */
export async function createServer(
  req: CreateZeaburServerRequest,
): Promise<BackofficeZeaburServer> {
  const db = getSupabase();

  // Validate code format: [a-z0-9][a-z0-9-]{1,63}
  if (!/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$|^[a-z0-9]$/.test(req.code)) {
    throw new CodeValidationError("Code must match [a-z0-9][a-z0-9-]{1,63}");
  }

  // Validate required fields
  if (!req.projectId || req.projectId.trim() === "") {
    throw new ValidationError("projectId is required");
  }
  if (!req.environmentId || req.environmentId.trim() === "") {
    throw new ValidationError("environmentId is required");
  }
  if (req.maxInstances < 0) {
    throw new ValidationError("maxInstances must be >= 0");
  }

  // Attempt insert
  const { data, error } = await db
    .from("zeabur_servers")
    .insert({
      code: req.code,
      label: req.label,
      cloud: req.cloud,
      region_hint: req.regionHint ?? null,
      project_id: req.projectId,
      environment_id: req.environmentId,
      max_instances: req.maxInstances,
      status: "active",
      notes: req.notes ?? null,
    } as Record<string, unknown>)
    .select()
    .single();

  if (error) {
    if (error.code === "23505") {
      // Unique constraint violation on code
      throw new DuplicateCodeError(req.code);
    }
    throw new Error(`Failed to create server: ${error.message}`);
  }

  const row = data as ZeaburServerRow;
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    cloud: row.cloud,
    regionHint: row.region_hint,
    projectId: row.project_id,
    environmentId: row.environment_id,
    zeaburServerId: row.zeabur_server_id,
    maxInstances: row.max_instances,
    status: row.status,
    liveInstanceCount: 0,
    freeSlots: row.max_instances,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    notes: row.notes,
  };
}

/**
 * Patch a Zeabur server. Disallows direct status='retired' (use retireServer).
 * Runtime-validates status to only accept 'active' | 'draining'.
 */
export async function patchServer(
  id: string,
  req: PatchZeaburServerRequest,
): Promise<BackofficeZeaburServer> {
  const db = getSupabase();

  // Runtime validation: read current status first to check for invalid transitions
  const { data: currentRow, error: currentError } = await db
    .from("zeabur_servers")
    .select("status")
    .eq("id", id)
    .single();

  if (currentError || !currentRow) {
    throw new NotFoundError("Server not found");
  }

  const currentStatus = (currentRow as { status: string }).status;

  // Check for invalid status transitions
  if (currentStatus === "retired" && req.status !== undefined) {
    throw new InvalidStatusTransitionError(
      "Cannot transition retired server to any other status",
    );
  }

  // Runtime-validate incoming status: must be "active" or "draining", never "retired"
  if (req.status !== undefined && !["active", "draining"].includes(req.status)) {
    throw new ValidationError(
      `Invalid status: ${req.status}. Only 'active' or 'draining' allowed via PATCH. Use POST /retire for retirement.`,
    );
  }

  const payload: Record<string, unknown> = {};
  if (req.label !== undefined) payload.label = req.label;
  if (req.cloud !== undefined) payload.cloud = req.cloud;
  if (req.regionHint !== undefined) payload.region_hint = req.regionHint;
  if (req.maxInstances !== undefined) {
    if (req.maxInstances < 0) {
      throw new ValidationError("maxInstances must be >= 0");
    }
    payload.max_instances = req.maxInstances;
  }
  if (req.status !== undefined) {
    payload.status = req.status;
  }
  if (req.notes !== undefined) payload.notes = req.notes;

  const { data, error } = await db
    .from("zeabur_servers")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new Error(`Failed to patch server: ${error.message}`);
  }

  if (!data) {
    throw new NotFoundError("Server not found");
  }

  // Re-fetch load info for complete response
  const { data: loadData, error: loadError } = await db
    .from("zeabur_server_load")
    .select("*")
    .eq("id", id)
    .single();

  if (loadError || !loadData) {
    throw new Error("Failed to fetch updated server load");
  }

  const row = data as ZeaburServerRow;
  const load = loadData as ZeaburServerLoadRow;

  return {
    id: row.id,
    code: row.code,
    label: row.label,
    cloud: row.cloud,
    regionHint: row.region_hint,
    projectId: row.project_id,
    environmentId: row.environment_id,
    zeaburServerId: row.zeabur_server_id,
    maxInstances: row.max_instances,
    status: row.status,
    liveInstanceCount: load.live_instance_count,
    freeSlots: load.free_slots,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    notes: row.notes,
  };
}

/**
 * Retire a Zeabur server. Only allows if live_instance_count === 0.
 * Calls the retire_zeabur_server RPC for transaction safety.
 */
export async function retireServer(id: string): Promise<void> {
  const db = getSupabase();

  const { error } = await db.rpc("retire_zeabur_server", {
    p_id: id,
  });

  if (error) {
    if (error.code === "P0002") {
      throw new NotFoundError("Server not found");
    }
    if (error.code === "23505") {
      throw new ServerAlreadyRetiredError();
    }
    if (error.code === "23502") {
      throw new ServerHasLiveInstancesError();
    }
    throw new Error(`Failed to retire server: ${error.message}`);
  }

  // TODO(audit): emit zeabur_server.retired
}

/**
 * List placements visible to portal members (active + draining, no internals).
 * Used by portal-api /portal/regions endpoint.
 */
export async function listPortalPlacements(): Promise<PortalPlacement[]> {
  const db = getSupabase();

  const { data, error } = await db
    .from("zeabur_server_load")
    .select("*")
    .in("status", ["active", "draining"])
    .order("code", { ascending: true });

  if (error) {
    throw new Error(`Failed to list portal placements: ${error.message}`);
  }

  return (data as ZeaburServerLoadRow[] | null)?.map((row) => ({
    code: row.code,
    label: row.label,
    cloud: row.cloud,
    regionHint: row.region_hint,
    available: row.status === "active" && row.free_slots > 0,
  })) ?? [];
}

// ============================================================================
// Error Types
// ============================================================================

export class ValidationError extends Error {
  readonly code = "validation_failed";
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class CodeValidationError extends ValidationError {
  constructor(message: string) {
    super(message);
    this.name = "CodeValidationError";
  }
}

export class DuplicateCodeError extends Error {
  readonly code = "duplicate_code";
  constructor(code: string) {
    super(`Server code already exists: ${code}`);
    this.name = "DuplicateCodeError";
  }
}

export class NotFoundError extends Error {
  readonly code = "not_found";
  constructor(message: string = "Not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class InvalidStatusTransitionError extends Error {
  readonly code = "invalid_status_transition";
  constructor(message: string) {
    super(message);
    this.name = "InvalidStatusTransitionError";
  }
}

export class ServerHasLiveInstancesError extends Error {
  readonly code = "server_has_live_instances";
  constructor() {
    super("Cannot retire server with live instances");
    this.name = "ServerHasLiveInstancesError";
  }
}

export class ServerAlreadyRetiredError extends Error {
  readonly code = "already_retired";
  constructor() {
    super("Server is already retired");
    this.name = "ServerAlreadyRetiredError";
  }
}
