import { Hono } from "hono";
import type {
  PortalInstanceCreateRequest,
  PortalInstanceResponse,
  OrchestratorInstanceResponse,
} from "@iclawagent/shared";
import { ZEABUR_DEFAULTS, PROVIDER_REGIONS, PORTAL_ACTIONS } from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { getOwnedInstance, OwnershipError } from "../lib/ownership.js";
import { writePortalAudit } from "../services/audit-log.js";
import { assertWaitlistApproved } from "../lib/waitlist-gate.js";
import { assertMemberActive, memberGateDenial } from "../lib/member-gate.js";

export const instanceRouter = new Hono();

function toPortalInstance(
  r: OrchestratorInstanceResponse,
): PortalInstanceResponse {
  return {
    id: r.id,
    status: r.status,
    region: r.region,
    provider: r.provider ?? "zeabur",
    createdAt: r.createdAt,
  };
}

// ─── POST /instances — Provision ──────────────────────────────────────────────

instanceRouter.post("/instances", async (c) => {
  const user = c.get("user");

  // Cost gate — before the optional body parse and before the main try, so
  // an unapproved member generates zero orchestrator control-plane traffic
  // (FR-4). This try/catch sits OUTSIDE the existing one below: a 503 here
  // must not be swallowed into `provision_failed` 500 by the `:95-121` catch
  // chain in this file.
  try {
    await assertWaitlistApproved(user.id);
  } catch (err) {
    const denial = memberGateDenial(err);
    if (denial) return c.json({ error: denial.code }, denial.status);
    throw err;
  }

  let body: PortalInstanceCreateRequest = {};
  try {
    body = await c.req.json<PortalInstanceCreateRequest>();
  } catch {
    // Body is optional for this endpoint; default region will be used.
  }

  try {
    const provider = body.provider ?? "zeabur";

    // Phase 2: For Zeabur, region is optional (auto-balance if not provided).
    // Validate code existence + member-visible status if a preference is given.
    // Capacity check is NOT done here — orchestrator owns that.
    // For Fly.io, keep legacy fallback for backward compat.
    const requestedRegion = body.region?.trim();
    let region: string | undefined =
      requestedRegion && requestedRegion.length > 0 ? requestedRegion : undefined;
    if (provider === "zeabur" && region) {
      const placements = await orch.listPortalPlacements();
      const match = placements.find((p) => p.code === region);
      if (!match) {
        return c.json({ error: "placement_unknown" }, 400);
      }
    } else if (provider !== "zeabur" && !region) {
      region = process.env.OPENCLAW_DEFAULT_REGION ?? "ewr";
    }

    const result = await orch.provisionInstance({
      memberId: user.id,
      region,
      provider,
      spec: body.spec,
      allowFallback: true, // Phase 2: default true, allow fallback on exhaustion
    });
    const httpStatus = result.status === "provisioning" ? 202 : 201;

    // Log stable DB instance_id + safe fields only — never internalEndpoint,
    // machineId, or deepLinkToken (design §9.4 route-drift constraint).
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.INSTANCE_PROVISION,
        outcome: "success",
        targetType: "instance",
        targetId: result.instanceId,
        target: { instanceId: result.instanceId },
        changedFields: ["provider", "region", "status"],
        changes: {
          provider: { before: null, after: provider },
          region: { before: null, after: region ?? null },
          status: { before: null, after: result.status },
        },
      },
      c.get("requestContext"),
    );

    return c.json(
      {
        id: result.instanceId,
        status: result.status,
        internalEndpoint: result.internalEndpoint,
      },
      httpStatus,
    );
  } catch (err) {
    const isPoolExhausted =
      err instanceof Error &&
      (err.message.includes("Orchestrator 409") &&
        err.message.includes("PLACEMENT_POOL_EXHAUSTED"));
    if (isPoolExhausted) {
      return c.json({ error: "PLACEMENT_POOL_EXHAUSTED" }, 409);
    }
    const isInstanceConflict =
      err instanceof Error &&
      (err.message.includes("Orchestrator 409") ||
        err.message.includes("instance_already_exists") ||
        err.message.includes("uq_instances_member"));
    if (isInstanceConflict) {
      return c.json({ error: "instance_already_exists" }, 409);
    }
    // Defensive: orchestrator reports unknown placement code (race: admin retired
    // the server between portal's GET /regions and this POST).
    const isUnknownPlacement =
      err instanceof Error &&
      err.message.includes("UNKNOWN_PLACEMENT_CODE");
    if (isUnknownPlacement) {
      return c.json({ error: "placement_unknown" }, 400);
    }
    console.error("[portal-api] Provision failed:", err);
    return c.json({ error: "provision_failed" }, 500);
  }
});

// ─── GET /instances — List member's instances ─────────────────────────────────

instanceRouter.get("/instances", async (c) => {
  const user = c.get("user");

  try {
    const instances = await orch.listInstances(user.id);
    return c.json(instances.map(toPortalInstance));
  } catch (err) {
    console.error("[portal-api] List instances failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── GET /instances/regions — Get provider regions ────────────────────────────

instanceRouter.get("/instances/regions", async (c) => {
  return c.json(PROVIDER_REGIONS);
});

// ─── GET /instances/:id — Get status ──────────────────────────────────────────

instanceRouter.get("/instances/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    const instance = await getOwnedInstance(id, user.id);
    return c.json(toPortalInstance(instance));
  } catch (err) {
    if (err instanceof OwnershipError) {
      return c.json({ error: "not_found" }, 404);
    }
    console.error("[portal-api] Get instance failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── POST /instances/:id/stop ─────────────────────────────────────────────────

instanceRouter.post("/instances/:id/stop", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    await getOwnedInstance(id, user.id);
    await orch.stopInstance(id);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.INSTANCE_STOP,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        changedFields: ["status"],
        changes: { status: { before: null, after: "stopped" } },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    if (err instanceof OwnershipError) {
      return c.json({ error: "not_found" }, 404);
    }
    console.error("[portal-api] Stop instance failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── POST /instances/:id/start ────────────────────────────────────────────────

instanceRouter.post("/instances/:id/start", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  // Starting a stopped container resumes billing, so it is a spend action and
  // needs the same disabled-member gate as POST /instances. Deliberately
  // `assertMemberActive`, NOT `assertWaitlistApproved`: approval governs
  // creating a workspace, and a member approved before the waitlist existed
  // must still be able to restart the instance they already own.
  //
  // /stop and DELETE are intentionally left ungated — both REDUCE spend, and
  // blocking a disabled member from stopping their own container would be
  // perverse. Own try/catch, outside the one below, so a 503 is not swallowed
  // into that catch's generic 500.
  try {
    await assertMemberActive(user.id);
  } catch (err) {
    const denial = memberGateDenial(err);
    if (denial) return c.json({ error: denial.code }, denial.status);
    throw err;
  }

  try {
    await getOwnedInstance(id, user.id);
    await orch.startInstance(id);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.INSTANCE_START,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        changedFields: ["status"],
        changes: { status: { before: null, after: "running" } },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    if (err instanceof OwnershipError) {
      return c.json({ error: "not_found" }, 404);
    }
    console.error("[portal-api] Start instance failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── DELETE /instances/:id — Destroy ──────────────────────────────────────────

instanceRouter.delete("/instances/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    await getOwnedInstance(id, user.id);
    await orch.destroyInstance(id);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.INSTANCE_DESTROY,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        changedFields: ["status"],
        changes: { status: { before: null, after: "destroyed" } },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    if (err instanceof OwnershipError) {
      return c.json({ error: "not_found" }, 404);
    }
    console.error("[portal-api] Destroy instance failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});
