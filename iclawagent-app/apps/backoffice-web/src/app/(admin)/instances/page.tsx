"use client";

import { useEffect, useState, useCallback } from "react";
import { RefreshCw, CircleStop, Trash2, ArrowUpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { DEMO_MODE } from "@/lib/demo/config";
import { demoDisabledProps } from "@/lib/demo/disabled";
import { formatDateTime, planLabel, statusBadgeVariant } from "@/lib/utils";
import type {
  OrchestratorInstanceResponse,
  OrchestratorHealthResponse,
  BackofficePairingRow,
} from "@iclawagent/shared";

const KNOWN_IMAGES = [
  "ghcr.io/iclawagent/iclaw-openclaw:oc.0606.sidecar.0627.28",
  "ghcr.io/iclawagent/iclaw-openclaw:oc.0411.sidecar.0414f",
  "ghcr.io/iclawagent/iclaw-openclaw:oc.0411.sidecar.0412",
  "ghcr.io/iclawagent/iclaw-openclaw:oc.0324.sidecar.0412",
];

const CURRENT_IMAGE = KNOWN_IMAGES[0];
const CURRENT_TAG = CURRENT_IMAGE.match(/:([^:]+)$/)?.[1] ?? "";

type UpgradeResult = {
  instanceId: string;
  status: "upgrading" | "done" | "failed";
  error?: string;
};

export default function InstancesPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [instances, setInstances] = useState<
    OrchestratorInstanceResponse[] | null
  >(null);
  const [health, setHealth] = useState<OrchestratorHealthResponse | null>(null);
  const [pairingMap, setPairingMap] = useState<
    Map<string, BackofficePairingRow>
  >(new Map());
  const [loading, setLoading] = useState(true);
  const [actionTarget, setActionTarget] = useState<{
    id: string;
    action: "stop" | "destroy";
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeImageRef, setUpgradeImageRef] = useState(KNOWN_IMAGES[0]);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const [upgradeResults, setUpgradeResults] = useState<UpgradeResult[] | null>(
    null,
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [inst, hlth, pairings] = await Promise.all([
        api.instances.list(),
        api.instances.health().catch(() => null),
        api.instances.pairings().catch(() => ({ rows: [] })),
      ]);
      setInstances(inst);
      setHealth(hlth);
      const map = new Map<string, BackofficePairingRow>();
      for (const row of pairings.rows) {
        map.set(row.instanceId, row);
      }
      setPairingMap(map);
    } catch (err) {
      console.error("Failed to load instances:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (admin) fetchData();
  }, [admin, fetchData]);

  function getHealthInfo(instanceId: string) {
    return health?.instances.find((h) => h.id === instanceId);
  }

  async function handleAction() {
    if (!actionTarget) return;
    setActionLoading(true);
    try {
      if (actionTarget.action === "stop") {
        await api.instances.stop(actionTarget.id);
      } else {
        await api.instances.destroy(actionTarget.id);
      }
      setActionTarget(null);
      await fetchData();
    } catch (err) {
      console.error("Action failed:", err);
    } finally {
      setActionLoading(false);
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (!instances) return;
    const runningIds = instances
      .filter((i) => i.status === "running")
      .map((i) => i.id);
    if (selected.size === runningIds.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(runningIds));
    }
  }

  async function handleBatchUpgrade() {
    if (!upgradeImageRef || selected.size === 0) return;
    setUpgradeLoading(true);

    const ids = [...selected];
    const resultMap = new Map<string, UpgradeResult>(
      ids.map((id) => [id, { instanceId: id, status: "upgrading" }]),
    );
    const syncResults = () =>
      setUpgradeResults([...resultMap.values()]);
    syncResults();

    const pollRef = { active: true };
    const poll = async () => {
      while (pollRef.active) {
        await new Promise((r) => setTimeout(r, 5_000));
        if (!pollRef.active) break;
        try {
          const latest = await api.instances.list();
          setInstances(latest);
          for (const inst of latest) {
            const entry = resultMap.get(inst.id);
            if (entry?.status === "upgrading" && inst.imageVersion === upgradeImageRef) {
              entry.status = "done";
              syncResults();
            }
          }
        } catch { /* keep polling */ }
      }
    };
    poll();

    const upgradePromises = ids.map(async (id) => {
      try {
        await api.instances.upgrade(id, upgradeImageRef);
        const entry = resultMap.get(id)!;
        if (entry.status === "upgrading") entry.status = "done";
      } catch (err) {
        const entry = resultMap.get(id)!;
        if (entry.status !== "done") {
          entry.status = "failed";
          entry.error = err instanceof Error ? err.message : "upgrade_failed";
        }
      }
      syncResults();
    });

    await Promise.allSettled(upgradePromises);
    pollRef.active = false;

    setUpgradeLoading(false);
    setSelected(new Set());
    await fetchData();
  }

  function formatImageTag(imageVersion: string) {
    if (!imageVersion) return "—";
    const match = imageVersion.match(/:([^:]+)$/);
    return match ? match[1] : imageVersion;
  }

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const healthyCount =
    health?.instances.filter((h) => h.healthy).length ?? 0;
  const totalCount = instances?.length ?? 0;
  const runningCount =
    instances?.filter((i) => i.status === "running").length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Instances</h1>
          <p className="text-muted-foreground">
            Monitor and manage agent instances.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(DEMO_MODE || selected.size > 0) && (
            <>
              <Badge variant="outline" className="font-mono text-xs">
                {CURRENT_TAG}
              </Badge>
              <Button
                onClick={() => {
                  setUpgradeResults(null);
                  setUpgradeOpen(true);
                }}
                className="gap-2"
                {...demoDisabledProps()}
              >
                <ArrowUpCircle className="h-4 w-4" />
                Upgrade ({selected.size})
              </Button>
            </>
          )}
          <Button variant="outline" onClick={fetchData} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Health Summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Total</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Running</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-500">
              {runningCount}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Healthy</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-500">
              {healthyCount}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Unhealthy</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-500">
              {totalCount - healthyCount}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Instance Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">All Instances</CardTitle>
          <CardDescription>
            Select running instances to batch upgrade. Click actions to manage
            individual instances.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    className="rounded border-muted-foreground"
                    checked={
                      runningCount > 0 &&
                      selected.size === runningCount
                    }
                    onChange={toggleSelectAll}
                  />
                </TableHead>
                <TableHead>Instance ID</TableHead>
                <TableHead>Fly Machine ID</TableHead>
                <TableHead>Zeabur Service ID</TableHead>
                <TableHead>Member</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Health</TableHead>
                <TableHead>Gateway</TableHead>
                <TableHead>Region</TableHead>
                <TableHead>Image</TableHead>
                <TableHead>Last Health</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {instances?.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={12}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No instances found.
                  </TableCell>
                </TableRow>
              ) : (
                instances?.map((inst) => {
                  const h = getHealthInfo(inst.id);
                  const isRunning = inst.status === "running";
                  const pairing = pairingMap.get(inst.id);
                  return (
                    <TableRow
                      key={inst.id}
                      className={selected.has(inst.id) ? "bg-muted/50" : ""}
                    >
                      <TableCell>
                        <input
                          type="checkbox"
                          className="rounded border-muted-foreground"
                          checked={selected.has(inst.id)}
                          disabled={!isRunning}
                          onChange={() => toggleSelect(inst.id)}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {inst.id}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {inst.flyMachineId ?? "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {inst.zeaburServiceId ?? "—"}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <div className="text-sm font-medium">
                            {pairing?.memberEmail ?? inst.memberId}
                          </div>
                          <div className="font-mono text-xs text-muted-foreground">
                            {inst.memberId}
                          </div>
                          <div className="flex gap-1">
                            <Badge variant={statusBadgeVariant(pairing?.memberStatus ?? "unknown")}>
                              {pairing?.memberStatus ?? "unknown"}
                            </Badge>
                            {!DEMO_MODE && (
                              <Badge variant="outline">
                                {pairing?.plan ? planLabel(pairing.plan) : "unknown"}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(inst.status)}>
                          {inst.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {h ? (
                          <Badge
                            variant={h.healthy ? "success" : "destructive"}
                          >
                            {h.healthy ? "Healthy" : "Unhealthy"}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {h && h.gatewayRunning != null ? (
                          <Badge
                            variant={h.gatewayRunning ? "success" : "destructive"}
                          >
                            {h.gatewayRunning ? "Running" : "Stopped"}
                          </Badge>
                        ) : h?.healthy ? (
                          <span
                            className="text-muted-foreground"
                            title="Gateway process status could not be determined"
                          >
                            Unknown
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>{inst.region}</TableCell>
                      <TableCell
                        className="font-mono text-xs"
                        title={inst.imageVersion}
                      >
                        <span className={
                          inst.imageVersion === CURRENT_IMAGE
                            ? "text-green-600"
                            : "text-amber-500"
                        }>
                          {formatImageTag(inst.imageVersion)}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {inst.lastHealthAt
                          ? formatDateTime(inst.lastHealthAt)
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {isRunning && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setActionTarget({
                                  id: inst.id,
                                  action: "stop",
                                })
                              }
                              {...demoDisabledProps()}
                            >
                              <CircleStop className="h-3 w-3" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            onClick={() =>
                              setActionTarget({
                                id: inst.id,
                                action: "destroy",
                              })
                            }
                            {...demoDisabledProps()}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Confirm Stop/Destroy Dialog */}
      <Dialog
        open={!!actionTarget}
        onOpenChange={(open) => !open && setActionTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {actionTarget?.action === "stop"
                ? "Force Stop Instance"
                : "Force Destroy Instance"}
            </DialogTitle>
            <DialogDescription>
              {actionTarget?.action === "stop"
                ? "This will force stop the machine. The member will need to restart it."
                : "This will permanently destroy the machine and its volume. This action cannot be undone."}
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
              variant="destructive"
              onClick={handleAction}
              disabled={actionLoading}
            >
              {actionLoading
                ? "Processing..."
                : actionTarget?.action === "stop"
                  ? "Stop"
                  : "Destroy"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch Upgrade Dialog */}
      <Dialog open={upgradeOpen} onOpenChange={setUpgradeOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Upgrade Instances</DialogTitle>
            <DialogDescription>
              Upgrade {selected.size} selected instance(s) to a new image.
              Instances will be restarted during the upgrade.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="imageRef">Image Reference</Label>
              <Input
                id="imageRef"
                placeholder="ghcr.io/iclawagent/iclaw-openclaw:oc.MMDD.sidecar.MMDD"
                value={upgradeImageRef}
                onChange={(e) => setUpgradeImageRef(e.target.value)}
                disabled={upgradeLoading}
                list="known-images"
              />
              <datalist id="known-images">
                {KNOWN_IMAGES.map((img) => (
                  <option key={img} value={img} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">
                Tag format: oc.MMDD.sidecar.MMDD (e.g.
                oc.0324.sidecar.0329)
              </p>
            </div>
            {upgradeResults && (
              <div className="space-y-1 rounded-md border p-3 text-sm">
                <p className="font-medium">
                  {upgradeResults.filter((r) => r.status === "done").length}/
                  {upgradeResults.length} completed
                </p>
                {upgradeResults.map((r) => (
                  <div
                    key={r.instanceId}
                    className="flex items-center gap-2 font-mono text-xs"
                  >
                    <span
                      className={
                        r.status === "done"
                          ? "text-green-500"
                          : r.status === "failed"
                            ? "text-red-500"
                            : "text-amber-500 animate-pulse"
                      }
                    >
                      {r.status === "done"
                        ? "DONE"
                        : r.status === "failed"
                          ? "FAIL"
                          : "..."}
                    </span>
                    <span>{r.instanceId.slice(0, 8)}...</span>
                    {r.error && (
                      <span className="text-muted-foreground">{r.error}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setUpgradeOpen(false)}
              disabled={upgradeLoading}
            >
              {upgradeResults && !upgradeLoading ? "Close" : "Cancel"}
            </Button>
            {(!upgradeResults || upgradeLoading) && (
              <Button
                onClick={handleBatchUpgrade}
                disabled={upgradeLoading || !upgradeImageRef}
              >
                {upgradeLoading ? "Upgrading..." : "Start Upgrade"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
