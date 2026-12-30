"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, UserCheck } from "lucide-react";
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
import { DEMO_MODE } from "@/lib/demo/config";
import { demoDisabledProps } from "@/lib/demo/disabled";
import { formatDateTime, planLabel, statusBadgeVariant } from "@/lib/utils";
import type { BackofficeWaitlistListItem } from "@iclawagent/shared";

type StatusFilter = "pending" | "approved" | "all";
type ApproveResult = { memberId: string; ok: boolean; error?: string };

const LIMIT = 20;
const FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "all", label: "All" },
];

export default function WaitlistPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [entries, setEntries] = useState<BackofficeWaitlistListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [freeSlots, setFreeSlots] = useState<number | null>(null);

  const [approveOpen, setApproveOpen] = useState(false);
  const [approveLoading, setApproveLoading] = useState(false);
  const [approveResults, setApproveResults] = useState<ApproveResult[] | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.waitlist.list({ status: statusFilter, page, limit: LIMIT });
      setEntries(resp.entries);
      setTotal(resp.total);
    } catch (err) {
      console.error("Failed to load waitlist:", err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page]);

  useEffect(() => {
    if (admin) fetchData();
  }, [admin, fetchData]);

  useEffect(() => {
    // Optional, cheap (§6): free-capacity warning for the approve dialog.
    api.zeaburServers
      .list()
      .then((servers) => setFreeSlots(servers.reduce((sum, s) => sum + s.freeSlots, 0)))
      .catch(() => setFreeSlots(null));
  }, []);

  function changeFilter(next: StatusFilter) {
    setStatusFilter(next);
    setPage(1);
    setSelected(new Set());
  }

  // Selection is scoped to what the admin can currently see. Both a filter
  // change and a page change must clear it — otherwise an id selected on an
  // earlier view stays selected off-screen and is submitted invisibly by the
  // "Approve (N)" button.
  function changePage(next: number) {
    setPage(next);
    setSelected(new Set());
  }

  const eligibleIds = (entries ?? [])
    .filter((e) => e.waitlistStatus === "pending")
    .map((e) => e.memberId);
  const allEligibleSelected =
    eligibleIds.length > 0 && eligibleIds.every((id) => selected.has(id));

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    // Select-all is scoped to eligible (pending) rows only, mirroring
    // instances/page.tsx's runningIds filter.
    setSelected(allEligibleSelected ? new Set() : new Set(eligibleIds));
  }

  async function handleApprove() {
    if (selected.size === 0) return;
    setApproveLoading(true);
    try {
      const ids = [...selected];
      const resp = await api.waitlist.approve(ids);
      setApproveResults(resp.results);
      const failedIds = resp.results.filter((r) => !r.ok).map((r) => r.memberId);
      // Post-approve selection reset: clear succeeded ids, keep failed ones
      // selected so the admin can retry without re-finding them.
      setSelected(new Set(failedIds));
      await fetchData();
    } catch (err) {
      console.error("Batch approve failed:", err);
    } finally {
      setApproveLoading(false);
    }
  }

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const emptyCopy =
    statusFilter === "pending"
      ? "No pending access requests."
      : statusFilter === "approved"
        ? "No approved requests yet."
        : "No access requests.";
  const totalPages = Math.max(1, Math.ceil(total / LIMIT));
  const overCapacity = freeSlots !== null && selected.size > freeSlots;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Access Requests</h1>
          <p className="text-muted-foreground">
            Members request access; an admin approves before an instance is
            provisioned.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(DEMO_MODE || selected.size > 0) && (
            <Button
              onClick={() => {
                setApproveResults(null);
                setApproveOpen(true);
              }}
              className="gap-2"
              {...demoDisabledProps()}
            >
              <UserCheck className="h-4 w-4" />
              Approve ({selected.size})
            </Button>
          )}
          <Button variant="outline" onClick={fetchData} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={statusFilter === f.value ? "default" : "outline"}
            onClick={() => changeFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Requests</CardTitle>
          <CardDescription>Only pending rows can be selected for approval.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    className="rounded border-muted-foreground"
                    checked={allEligibleSelected}
                    onChange={toggleSelectAll}
                  />
                </TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Name</TableHead>
                {!DEMO_MODE && <TableHead>Plan</TableHead>}
                <TableHead>Member Status</TableHead>
                <TableHead>Applied At</TableHead>
                <TableHead>Request Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!entries || entries.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={DEMO_MODE ? 7 : 8} className="py-8 text-center text-muted-foreground">
                    {emptyCopy}
                  </TableCell>
                </TableRow>
              ) : (
                entries.map((entry) => {
                  const eligible = entry.waitlistStatus === "pending";
                  return (
                    <TableRow
                      key={entry.memberId}
                      className={selected.has(entry.memberId) ? "bg-muted/50" : ""}
                    >
                      <TableCell>
                        <input
                          type="checkbox"
                          className="rounded border-muted-foreground"
                          checked={selected.has(entry.memberId)}
                          disabled={!eligible}
                          onChange={() => toggleSelect(entry.memberId)}
                        />
                      </TableCell>
                      <TableCell className="text-sm">{entry.email ?? "—"}</TableCell>
                      <TableCell className="text-sm">{entry.displayName ?? "—"}</TableCell>
                      {!DEMO_MODE && (
                        <TableCell>
                          {entry.plan ? (
                            <Badge variant="outline">{planLabel(entry.plan)}</Badge>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        {entry.memberStatus ? (
                          <Badge variant={statusBadgeVariant(entry.memberStatus)}>
                            {entry.memberStatus}
                          </Badge>
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(entry.appliedAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(entry.waitlistStatus)}>
                          {entry.waitlistStatus}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/members/${entry.memberId}`}>View</Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {total > LIMIT && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => changePage(page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => changePage(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Approve Dialog — stays open until the admin closes it; the refetch happens behind it. */}
      <Dialog open={approveOpen} onOpenChange={(open) => !approveLoading && setApproveOpen(open)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Approve Access Requests</DialogTitle>
            <DialogDescription>
              Approving does not change plan. Set Plus via the member&apos;s Plan
              Override BEFORE they create a workspace — provisioning hydrates
              the sidecar&apos;s quota snapshot at creation time, so approving
              first and upgrading later can leave a live workspace on a stale
              free-trial quota.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {overCapacity && (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                Approving {selected.size} member(s) exceeds the {freeSlots} free
                slot(s) currently available. This does not block approval, but
                provisioning may hit capacity limits.
              </p>
            )}
            {approveResults && (
              <div className="space-y-1 rounded-md border p-3 text-sm">
                <p className="font-medium">
                  {approveResults.filter((r) => r.ok).length}/{approveResults.length} approved
                </p>
                {approveResults.map((r) => (
                  <div key={r.memberId} className="flex items-center gap-2 font-mono text-xs">
                    <span className={r.ok ? "text-green-500" : "text-red-500"}>
                      {r.ok ? "OK" : (r.error ?? "fail").toUpperCase()}
                    </span>
                    <span>{r.memberId.slice(0, 8)}...</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setApproveOpen(false)}
              disabled={approveLoading}
            >
              {approveResults && !approveLoading ? "Close" : "Cancel"}
            </Button>
            {(!approveResults || approveLoading) && (
              <Button onClick={handleApprove} disabled={approveLoading}>
                {approveLoading ? "Approving..." : `Approve (${selected.size})`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
