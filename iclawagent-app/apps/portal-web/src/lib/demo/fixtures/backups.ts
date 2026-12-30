import type { PortalBackupListResponse } from "@iclawagent/shared";

const OPENCLAW_VERSION = "2026.6.6";

export const demoBackups: PortalBackupListResponse = {
  quota: { used: 4, limit: 10 },
  backups: [
    {
      id: "demo-backup-04",
      status: "completed",
      label: "Before skill update",
      sizeBytes: 18_664_652,
      openclawVersion: OPENCLAW_VERSION,
      createdAt: "2026-06-22T01:30:00.000Z",
      completedAt: "2026-06-22T01:31:12.000Z",
    },
    {
      id: "demo-backup-03",
      status: "completed",
      label: "Weekly backup, 15 June",
      sizeBytes: 17_930_649,
      openclawVersion: OPENCLAW_VERSION,
      createdAt: "2026-06-15T01:30:00.000Z",
      completedAt: "2026-06-15T01:31:05.000Z",
    },
    {
      id: "demo-backup-02",
      status: "completed",
      label: "After upgrade to 2026.6.6",
      sizeBytes: 16_252_928,
      openclawVersion: OPENCLAW_VERSION,
      createdAt: "2026-06-09T06:05:00.000Z",
      completedAt: "2026-06-09T06:06:01.000Z",
    },
    {
      id: "demo-backup-01",
      status: "completed",
      label: "Initial setup",
      sizeBytes: 9_437_184,
      openclawVersion: "2026.5.4",
      createdAt: "2026-05-04T03:10:00.000Z",
      completedAt: "2026-05-04T03:10:41.000Z",
    },
  ],
};
