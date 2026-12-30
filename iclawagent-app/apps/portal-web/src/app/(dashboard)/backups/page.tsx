"use client";

import { useEffect, useState, useCallback } from "react";
import { api } from "@/lib/api";
import { demoDisabledProps } from "@/lib/demo/config";
import type {
  PortalBackupResponse,
  PortalBackupListResponse,
} from "@iclawagent/shared";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  HardDrive,
  Plus,
  RotateCcw,
  Trash2,
  Loader2,
  AlertCircle,
  Archive,
} from "lucide-react";

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(1)} ${units[i]}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function statusBadge(status: PortalBackupResponse["status"]) {
  switch (status) {
    case "completed":
      return <Badge variant="success">Completed</Badge>;
    case "creating":
      return <Badge variant="warning">Creating...</Badge>;
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
    case "deleting":
      return <Badge variant="outline">Deleting...</Badge>;
  }
}

export default function BackupsPage() {
  const [data, setData] = useState<PortalBackupListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createLabel, setCreateLabel] = useState("");

  const [restoreTarget, setRestoreTarget] =
    useState<PortalBackupResponse | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<PortalBackupResponse | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const result = await api.backups.list();
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load backups");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const hasCreating = data.backups.some((b) => b.status === "creating");
    if (!hasCreating) return;
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, [data, load]);

  async function handleCreate() {
    setActionLoading("create");
    try {
      await api.backups.create(createLabel || undefined);
      setCreateOpen(false);
      setCreateLabel("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create backup");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRestore(id: string) {
    setActionLoading(`restore-${id}`);
    try {
      await api.backups.restore(id);
      setRestoreTarget(null);
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to restore backup",
      );
    } finally {
      setActionLoading(null);
    }
  }

  async function handleDelete(id: string) {
    setActionLoading(`delete-${id}`);
    try {
      await api.backups.delete(id);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete backup");
    } finally {
      setActionLoading(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <PageHeader
          title="Backups"
          description="Manage your OpenClaw configuration backups"
        />
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button
              disabled={data !== null && data.quota.used >= data.quota.limit}
              {...demoDisabledProps()}
            >
              <Plus className="mr-2 h-4 w-4" />
              Create Backup
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Backup</DialogTitle>
              <DialogDescription>
                This will stop your OpenClaw gateway temporarily to ensure data
                consistency.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="backup-label">Label (optional)</Label>
              <Input
                id="backup-label"
                placeholder="e.g. Before channel update"
                value={createLabel}
                onChange={(e) => setCreateLabel(e.target.value)}
                className="mt-2"
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleCreate}
                disabled={actionLoading === "create"}
              >
                {actionLoading === "create" && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Create Backup
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
          <button
            onClick={() => setError(null)}
            className="ml-auto text-red-500 hover:text-red-700"
          >
            ×
          </button>
        </div>
      )}

      {data && (
        <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
          <HardDrive className="h-4 w-4" />
          <span>
            {data.quota.used} / {data.quota.limit} backups used
          </span>
          <div className="h-2 w-32 overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-700">
            <div
              className="h-full rounded-full bg-cyan-500 transition-all"
              style={{
                width: `${data.quota.limit > 0 ? (data.quota.used / data.quota.limit) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {data && data.backups.length === 0 && (
        <Card className="mt-6">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Archive className="h-12 w-12 text-slate-300 dark:text-zinc-600" />
            <p className="mt-4 text-sm text-muted-foreground">
              No backups yet. Create your first backup to protect your
              configuration.
            </p>
          </CardContent>
        </Card>
      )}

      {data && data.backups.length > 0 && (
        <div className="mt-6 space-y-3">
          {data.backups.map((backup) => (
            <Card key={backup.id}>
              <CardContent className="flex items-center justify-between py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-3">
                    <p className="truncate text-sm font-medium text-foreground">
                      {backup.label || "Untitled Backup"}
                    </p>
                    {statusBadge(backup.status)}
                  </div>
                  <div className="mt-1 flex items-center gap-4 text-xs text-muted-foreground">
                    <span>{formatDate(backup.createdAt)}</span>
                    <span>{formatBytes(backup.sizeBytes)}</span>
                    {backup.openclawVersion && (
                      <span className="max-w-[200px] truncate">
                        {backup.openclawVersion}
                      </span>
                    )}
                  </div>
                </div>

                {backup.status === "completed" && (
                  <div className="ml-4 flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRestoreTarget(backup)}
                      disabled={actionLoading !== null}
                      {...demoDisabledProps()}
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                      Restore
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDeleteTarget(backup)}
                      disabled={actionLoading !== null}
                      className="text-red-600 hover:text-red-700 dark:text-red-400"
                      {...demoDisabledProps()}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                      Delete
                    </Button>
                  </div>
                )}

                {backup.status === "creating" && (
                  <Loader2 className="ml-4 h-5 w-5 animate-spin text-cyan-500" />
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={restoreTarget !== null}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore Backup</DialogTitle>
            <DialogDescription>
              This will replace your current OpenClaw configuration with the
              backup from{" "}
              {restoreTarget && formatDate(restoreTarget.createdAt)}. Your
              gateway will restart during the process.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => restoreTarget && handleRestore(restoreTarget.id)}
              disabled={actionLoading?.startsWith("restore")}
            >
              {actionLoading?.startsWith("restore") && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Confirm Restore
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Backup</DialogTitle>
            <DialogDescription>
              This will permanently delete the backup
              {deleteTarget?.label ? ` "${deleteTarget.label}"` : ""} created on{" "}
              {deleteTarget && formatDate(deleteTarget.createdAt)}. This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteTarget && handleDelete(deleteTarget.id)}
              disabled={actionLoading?.startsWith("delete")}
            >
              {actionLoading?.startsWith("delete") && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Delete Backup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
