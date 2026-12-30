import type {
  PortalPairingDeviceListResponse,
  PortalPairingStatusResponse,
} from "@iclawagent/shared";

export const demoPairingStatus: PortalPairingStatusResponse = {
  status: "connected",
};

export const demoPairingDevices: PortalPairingDeviceListResponse = {
  devices: [
    {
      id: "demo-device-01",
      label: "Amy's phone (demo)",
      connectedAt: "2026-06-10T08:42:00.000Z",
    },
  ],
};
