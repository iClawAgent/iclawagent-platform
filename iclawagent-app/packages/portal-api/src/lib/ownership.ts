import type { OrchestratorInstanceResponse } from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";

export class OwnershipError extends Error {
  readonly status = 404;
  constructor() {
    super("not_found");
  }
}

/**
 * Load an orchestrator instance and enforce that `userId` owns it.
 * Throws `OwnershipError` (maps to 404, never 403 — do not leak existence of
 * other members' instances) when the instance belongs to someone else.
 */
export async function getOwnedInstance(
  instanceId: string,
  userId: string,
): Promise<OrchestratorInstanceResponse> {
  let instance: OrchestratorInstanceResponse;
  try {
    instance = await orch.getInstance(instanceId);
  } catch (err) {
    // A nonexistent/deleted instance must look identical to a non-owned one —
    // surface both as OwnershipError (404) instead of leaking a 500 for the
    // former. Any other failure (transport, orchestrator 5xx) is rethrown.
    if (err instanceof Error && err.message.includes("404")) {
      throw new OwnershipError();
    }
    throw err;
  }
  if (instance.memberId !== userId) {
    throw new OwnershipError();
  }
  return instance;
}
