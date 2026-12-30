import { getSupabase } from "../env.js";
import {
  generatePresignedPutUrl,
  generatePresignedGetUrl,
  deleteR2Object,
} from "../clients/r2.js";
import {
  BACKUP_DEFAULTS,
  BACKUP_QUOTAS,
  type InstanceRow,
  type MemberBackupRow,
  type MemberPlan,
  type PortalBackupResponse,
  type PortalBackupListResponse,
  type SidecarBackupResponse,
} from "@iclawagent/shared";

const BACKUP_TIMEOUT_MS = 300_000;

type CallSidecarFn = (
  instance: InstanceRow,
  method: string,
  path: string,
  payload?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

function toPortalBackup(row: MemberBackupRow): PortalBackupResponse {
  return {
    id: row.id,
    status: row.status,
    label: row.label,
    sizeBytes: row.size_bytes,
    openclawVersion: row.openclaw_version,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export async function createBackup(
  instance: InstanceRow,
  memberId: string,
  plan: MemberPlan,
  label: string | undefined,
  callSidecar: CallSidecarFn,
): Promise<PortalBackupResponse> {
  const db = getSupabase();

  const quota = BACKUP_QUOTAS[plan];
  const { data: existing, error: countErr } = await db
    .from("member_backups")
    .select("id, size_bytes")
    .eq("member_id", memberId)
    .eq("status", "completed");
  if (countErr) throw new Error(`quota_check_failed: ${countErr.message}`);

  const completedBackups = (existing ?? []) as { id: string; size_bytes: number | null }[];
  if (completedBackups.length >= quota.maxBackups) {
    throw new Error("backup_quota_exceeded: maximum backups reached");
  }
  const totalSize = completedBackups.reduce((sum, b) => sum + (b.size_bytes ?? 0), 0);
  if (totalSize >= quota.maxTotalStorageBytes) {
    throw new Error("backup_storage_exceeded: total storage limit reached");
  }

  const backupId = crypto.randomUUID();
  const storageKey = `${BACKUP_DEFAULTS.r2KeyPrefix}${memberId}/${backupId}.tar.gz`;

  const { data: backup, error: insertErr } = await db
    .from("member_backups")
    .insert({
      id: backupId,
      member_id: memberId,
      instance_id: instance.id,
      status: "creating" as const,
      label: label ?? null,
      storage_key: storageKey,
      openclaw_version: instance.image_version,
    })
    .select()
    .single();
  if (insertErr || !backup) throw new Error(`backup_create_failed: ${insertErr?.message}`);

  try {
    const uploadUrl = await generatePresignedPutUrl(storageKey, BACKUP_DEFAULTS.presignedUrlTtlSec);

    const result = (await callSidecar(
      instance,
      "POST",
      "/admin/backup",
      { uploadUrl, backupId },
      BACKUP_TIMEOUT_MS,
    )) as SidecarBackupResponse;

    const { error: updateErr } = await db
      .from("member_backups")
      .update({
        status: "completed" as const,
        size_bytes: result.sizeBytes,
        checksum_sha256: result.checksumSha256,
        file_count: result.fileCount,
        completed_at: new Date().toISOString(),
      })
      .eq("id", backupId);
    if (updateErr) console.error("[backup] Failed to update status:", updateErr.message);

    return toPortalBackup({
      ...(backup as unknown as MemberBackupRow),
      status: "completed",
      size_bytes: result.sizeBytes,
      checksum_sha256: result.checksumSha256,
      file_count: result.fileCount,
      completed_at: new Date().toISOString(),
    });
  } catch (err) {
    await db
      .from("member_backups")
      .update({
        status: "failed" as const,
        error_message: err instanceof Error ? err.message : "unknown",
      })
      .eq("id", backupId);
    throw err;
  }
}

export async function restoreBackup(
  instance: InstanceRow,
  backupId: string,
  memberId: string,
  callSidecar: CallSidecarFn,
): Promise<{ ok: boolean; message: string }> {
  const db = getSupabase();

  const { data: backup, error } = await db
    .from("member_backups")
    .select("*")
    .eq("id", backupId)
    .eq("member_id", memberId)
    .eq("status", "completed")
    .single();
  if (error || !backup) throw new Error("backup_not_found_or_invalid");

  const row = backup as unknown as MemberBackupRow;

  const downloadUrl = await generatePresignedGetUrl(
    row.storage_key,
    BACKUP_DEFAULTS.presignedUrlTtlSec,
  );

  await callSidecar(
    instance,
    "POST",
    "/admin/restore",
    {
      downloadUrl,
      backupId,
      expectedChecksum: row.checksum_sha256 ?? undefined,
    },
    BACKUP_TIMEOUT_MS,
  );

  await db
    .from("instances")
    .update({
      last_restored_at: new Date().toISOString(),
      last_backup_id: backupId,
    })
    .eq("id", instance.id);

  return { ok: true, message: "Restore initiated. Gateway will restart." };
}

export async function deleteBackup(backupId: string, memberId: string): Promise<void> {
  const db = getSupabase();

  const { data: backup, error } = await db
    .from("member_backups")
    .select("*")
    .eq("id", backupId)
    .eq("member_id", memberId)
    .single();
  if (error || !backup) throw new Error("backup_not_found");

  const row = backup as unknown as MemberBackupRow;

  try {
    await deleteR2Object(row.storage_key);
  } catch (err) {
    console.warn("[backup] R2 delete failed (non-fatal):", err instanceof Error ? err.message : err);
  }

  const { error: delErr } = await db
    .from("member_backups")
    .delete()
    .eq("id", backupId);
  if (delErr) throw new Error(`backup_delete_failed: ${delErr.message}`);
}

export async function listBackups(
  memberId: string,
  plan: MemberPlan,
): Promise<PortalBackupListResponse> {
  const db = getSupabase();

  const { data, error } = await db
    .from("member_backups")
    .select("*")
    .eq("member_id", memberId)
    .neq("status", "deleting")
    .order("created_at", { ascending: false });

  if (error) throw new Error(`list_backups_failed: ${error.message}`);

  const rows = (data ?? []) as unknown as MemberBackupRow[];
  const completed = rows.filter((r) => r.status === "completed");

  return {
    backups: rows.map(toPortalBackup),
    quota: {
      used: completed.length,
      limit: BACKUP_QUOTAS[plan].maxBackups,
    },
  };
}

export async function getBackup(
  backupId: string,
  memberId: string,
): Promise<PortalBackupResponse> {
  const db = getSupabase();

  const { data, error } = await db
    .from("member_backups")
    .select("*")
    .eq("id", backupId)
    .eq("member_id", memberId)
    .single();

  if (error || !data) throw new Error("backup_not_found");
  return toPortalBackup(data as unknown as MemberBackupRow);
}
