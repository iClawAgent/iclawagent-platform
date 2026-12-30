import type {
  BackofficePairingRow,
  BackofficeZeaburServer,
  InstanceStatus,
  OrchestratorHealthResponse,
  OrchestratorInstanceResponse,
} from "@iclawagent/shared";
import { demoBotBindings, SHARED_BOT_USERNAME } from "./bots";
import { addHours, demoMembers } from "./members";
import { demoWaitlist } from "./waitlist";

/** OpenClaw 2026.6.6; same ref as CURRENT_IMAGE on the Instances page. */
export const DEMO_IMAGE =
  "ghcr.io/iclawagent/iclaw-openclaw:oc.0606.sidecar.0627.28";

// One per member, in member order.
const INSTANCE_IDS = [
  "demo-7f3a9c", "demo-1b8e42", "demo-c05d7a", "demo-94e1f6", "demo-3ac7b0",
  "demo-e62f18", "demo-58d09b", "demo-a17c3e", "demo-0f94d5", "demo-b3682a",
  "demo-6de5c1", "demo-29f07b", "demo-d8a413", "demo-41bc6f", "demo-f70e92",
  "demo-85c2da", "demo-1ed739", "demo-ca4b08", "demo-73f61e", "demo-06ad5c",
  "demo-9e18b7", "demo-52c3f0", "demo-ab7d64", "demo-e8905f",
];

const STATUS_OVERRIDES: Record<string, InstanceStatus> = {
  Hugo: "stopped",
  Quinn: "stopped",
  Xena: "provisioning",
};

const LAST_HEALTH: Record<InstanceStatus, string | null> = {
  running: "2026-08-28T07:58:00.000Z",
  stopped: "2026-08-24T09:12:00.000Z",
  provisioning: null,
  error: null,
  destroyed: null,
};

export const demoInstances: OrchestratorInstanceResponse[] = INSTANCE_IDS.map(
  (id, i) => {
    const member = demoMembers[i];
    const status = STATUS_OVERRIDES[member.displayName ?? ""] ?? "running";
    const approvedAt = demoWaitlist.find(
      (entry) => entry.memberId === member.id,
    )?.approvedAt;
    return {
      id,
      memberId: member.id,
      status,
      region: i % 3 === 2 ? "demo-ap-east" : "demo-us-west",
      provider: "zeabur",
      flyMachineId: null,
      imageVersion: DEMO_IMAGE,
      createdAt: approvedAt
        ? addHours(approvedAt, 0.2)
        : addHours(member.createdAt, 2),
      lastHealthAt: LAST_HEALTH[status],
      zeaburServiceId: `demo-svc-${String(i + 1).padStart(2, "0")}`,
    };
  },
);

export const demoHealth: OrchestratorHealthResponse = {
  instances: demoInstances.map((inst) => {
    const running = inst.status === "running";
    return {
      id: inst.id,
      memberId: inst.memberId,
      status: inst.status,
      machineState: running
        ? "started"
        : inst.status === "stopped"
          ? "stopped"
          : "starting",
      healthy: running,
      lastHealthAt: inst.lastHealthAt,
      gatewayRunning: running ? true : null,
    };
  }),
};

/** One row per instance: the Instances page also reads member details from here. */
export const demoPairings: BackofficePairingRow[] = demoInstances.map(
  (inst, i) => {
    const member = demoMembers[i];
    const binding = demoBotBindings.find((b) => b.memberId === member.id);
    return {
      instanceId: inst.id,
      instanceCode: inst.id.slice(0, 8),
      instanceStatus: inst.status,
      region: inst.region,
      provider: inst.provider,
      flyMachineId: inst.flyMachineId,
      imageVersion: inst.imageVersion,
      createdAt: inst.createdAt,
      memberId: member.id,
      memberEmail: member.email,
      memberDisplayName: member.displayName,
      memberStatus: member.status,
      plan: member.plan,
      telegramUserId: member.telegramUserId,
      telegramBotType: member.telegramBotType,
      botUsername: binding?.botUsername ?? SHARED_BOT_USERNAME,
      zeaburServiceId: inst.zeaburServiceId,
    };
  },
);

/** The servers page is hidden in demo mode, but Access Requests reads free capacity. */
export const demoZeaburServers: BackofficeZeaburServer[] = [
  {
    id: "00000000-0000-4000-b000-000000000001",
    code: "demo-1",
    label: "Demo server",
    cloud: "Demo",
    regionHint: null,
    projectId: "demo-project",
    environmentId: "demo-environment",
    zeaburServerId: null,
    maxInstances: 40,
    status: "active",
    liveInstanceCount: demoInstances.length,
    freeSlots: 40 - demoInstances.length,
    createdAt: "2026-06-01T01:00:00.000Z",
    updatedAt: "2026-06-01T01:00:00.000Z",
    notes: null,
  },
];
