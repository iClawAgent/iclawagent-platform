"use client";

import { useEffect, useState, useCallback } from "react";
import {
  RefreshCw,
  Plus,
  Edit2,
  Pause,
  Play,
  Trash2,
  Power,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/utils";
import type { BackofficeZeaburServer } from "@iclawagent/shared";
import { ServerDialog } from "./server-dialog";

export default function ZeaburServersPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [servers, setServers] = useState<BackofficeZeaburServer[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingServer, setEditingServer] =
    useState<BackofficeZeaburServer | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [actionTarget, setActionTarget] = useState<{
    id: string;
    action: "drain" | "activate" | "retire";
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchServers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.zeaburServers.list();
      setServers(data);
    } catch (err) {
      console.error("Failed to load servers:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (admin) {
      fetchServers();
      const interval = setInterval(fetchServers, 15000);
      return () => clearInterval(interval);
    }
  }, [admin, fetchServers]);

  async function handleAction() {
    if (!actionTarget) return;
    setActionLoading(true);
    try {
      if (actionTarget.action === "drain") {
        await api.zeaburServers.patch(actionTarget.id, { status: "draining" });
      } else if (actionTarget.action === "activate") {
        await api.zeaburServers.patch(actionTarget.id, { status: "active" });
      } else if (actionTarget.action === "retire") {
        await api.zeaburServers.retire(actionTarget.id);
      }
      setActionTarget(null);
      await fetchServers();
    } catch (err) {
      console.error("Action failed:", err);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleDialogClose() {
    setShowDialog(false);
    setEditingServer(null);
    await fetchServers();
  }

  function openEditDialog(server: BackofficeZeaburServer) {
    setEditingServer(server);
    setShowDialog(true);
  }

  function openCreateDialog() {
    setEditingServer(null);
    setShowDialog(true);
  }

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  function getStatusBadge(status: string) {
    switch (status) {
      case "active":
        return <Badge variant="success">Active</Badge>;
      case "draining":
        return <Badge variant="secondary">Draining</Badge>;
      case "retired":
        return <Badge variant="outline">Retired</Badge>;
      case "provisioning":
        return <Badge variant="secondary">Provisioning</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            Zeabur Servers
          </h1>
          <p className="text-muted-foreground">
            Manage Zeabur server registrations and monitor live instance counts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={fetchServers} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button onClick={openCreateDialog} className="gap-2">
            <Plus className="h-4 w-4" />
            Add Server
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">All Servers</CardTitle>
          <CardDescription>
            Click Edit to modify metadata. Use Drain/Activate to control new
            placements. Retire is only available when live instances = 0.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Label</TableHead>
                <TableHead>Cloud</TableHead>
                <TableHead>Region Hint</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Live / Max</TableHead>
                <TableHead>Free Slots</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers?.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No servers registered.
                  </TableCell>
                </TableRow>
              ) : (
                servers?.map((server) => (
                  <TableRow key={server.id}>
                    <TableCell className="font-mono text-xs">
                      {server.code}
                    </TableCell>
                    <TableCell>{server.label}</TableCell>
                    <TableCell>{server.cloud}</TableCell>
                    <TableCell>{server.regionHint ?? "—"}</TableCell>
                    <TableCell>{getStatusBadge(server.status)}</TableCell>
                    <TableCell>
                      {server.liveInstanceCount} / {server.maxInstances}
                    </TableCell>
                    <TableCell>{server.freeSlots}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditDialog(server)}
                          title="Edit server"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        {server.status === "active" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setActionTarget({
                                id: server.id,
                                action: "drain",
                              })
                            }
                            title="Drain (prevent new placements)"
                          >
                            <Pause className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {server.status === "draining" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setActionTarget({
                                id: server.id,
                                action: "activate",
                              })
                            }
                            title="Reactivate"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={server.liveInstanceCount > 0}
                          onClick={() =>
                            setActionTarget({
                              id: server.id,
                              action: "retire",
                            })
                          }
                          className={
                            server.liveInstanceCount > 0
                              ? "opacity-50 cursor-not-allowed"
                              : "text-destructive hover:text-destructive"
                          }
                          title={
                            server.liveInstanceCount > 0
                              ? `Cannot retire: ${server.liveInstanceCount} live instance(s)`
                              : "Retire server"
                          }
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Edit/Create Dialog */}
      <ServerDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        server={editingServer}
        onSaved={handleDialogClose}
      />

      {/* Action Confirmation Dialog */}
      <Dialog
        open={!!actionTarget}
        onOpenChange={(open) => !open && setActionTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {actionTarget?.action === "drain"
                ? "Drain Server"
                : actionTarget?.action === "activate"
                  ? "Reactivate Server"
                  : "Retire Server"}
            </DialogTitle>
            <DialogDescription>
              {actionTarget?.action === "drain"
                ? "Draining prevents new instance placements but allows existing instances to continue running."
                : actionTarget?.action === "activate"
                  ? "Reactivating will allow new instance placements on this server."
                  : "Retiring will permanently deactivate this server. This action cannot be undone. Ensure all instances are destroyed first."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setActionTarget(null)}
              disabled={actionLoading}
            >
              Cancel
            </Button>
            <Button
              variant={
                actionTarget?.action === "retire" ? "destructive" : "default"
              }
              onClick={handleAction}
              disabled={actionLoading}
            >
              {actionLoading
                ? "Processing..."
                : actionTarget?.action === "drain"
                  ? "Drain"
                  : actionTarget?.action === "activate"
                    ? "Activate"
                    : "Retire"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
