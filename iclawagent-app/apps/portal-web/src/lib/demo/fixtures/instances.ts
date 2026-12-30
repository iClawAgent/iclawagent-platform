import type {
  GatewayStatusResponse,
  PortalInstanceResponse,
  PortalPlacement,
  PortalRegionOptionsResponse,
} from "@iclawagent/shared";

export const demoInstance: PortalInstanceResponse = {
  id: "demo-7f3a9c",
  status: "running",
  region: "demo-us-west",
  provider: "zeabur",
  createdAt: "2026-05-04T02:24:00.000Z",
};

export const demoGatewayStatus: GatewayStatusResponse = {
  running: true,
  pids: [101],
};

export const demoPlacements: PortalPlacement[] = [
  {
    code: "demo-us-west",
    label: "US West (demo)",
    cloud: "Example Cloud",
    regionHint: "us-west",
    available: true,
  },
  {
    code: "demo-ap-east",
    label: "Asia East (demo)",
    cloud: "Example Cloud",
    regionHint: "ap-east",
    available: true,
  },
];

export const demoRegionOptions: PortalRegionOptionsResponse = {
  flyio: [],
  zeabur: demoPlacements.map(({ code, label, cloud }) => ({ code, label, cloud })),
};
