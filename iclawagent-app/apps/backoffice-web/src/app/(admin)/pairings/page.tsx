"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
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
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import { formatDateTime, planLabel, statusBadgeVariant } from "@/lib/utils";
import type { BackofficePairingRow } from "@iclawagent/shared";

export default function PairingsPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [rows, setRows] = useState<BackofficePairingRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchData() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.instances.pairings();
      setRows(res.rows);
    } catch (err) {
      console.error("Failed to load pairings:", err);
      setError("Failed to load pairings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (admin) fetchData();
  }, [admin]); // eslint-disable-line react-hooks/exhaustive-deps

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const total = rows?.length ?? 0;
  const platformCount =
    rows?.filter((r) => r.telegramBotType === "platform").length ?? 0;
  const byobCount = rows?.filter((r) => r.telegramBotType === "byob").length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Pairings</h1>
          <p className="text-muted-foreground">
            Member / Telegram / OpenClaw / Fly mapping overview.
          </p>
        </div>
        <Button variant="outline" onClick={fetchData} className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Total Pairings</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Platform Bot</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{platformCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">BYOB Bot</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{byobCount}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Pairing Table</CardTitle>
          <CardDescription>
            Showing instance short code, member, telegram, and Fly mapping.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Instance Code</TableHead>
                <TableHead>Instance ID</TableHead>
                <TableHead>Member</TableHead>
                <TableHead>Telegram User</TableHead>
                <TableHead>Bot Type</TableHead>
                <TableHead>Bot Username</TableHead>
                <TableHead>Fly Machine ID</TableHead>
                <TableHead>Zeabur Service ID</TableHead>
                <TableHead>Image Version</TableHead>
                <TableHead>Instance Status</TableHead>
                <TableHead>Created At</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {error ? (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="py-8 text-center text-destructive"
                  >
                    {error}
                  </TableCell>
                </TableRow>
              ) : rows?.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No pairing rows found.
                  </TableCell>
                </TableRow>
              ) : (
                rows?.map((row) => (
                  <TableRow key={row.instanceId}>
                    <TableCell className="font-mono text-xs">
                      {row.instanceCode}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.instanceId}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <div className="text-sm font-medium">
                          {row.memberEmail ?? row.memberId}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {row.memberId}
                        </div>
                        <div className="flex gap-1">
                          <Badge variant={statusBadgeVariant(row.memberStatus ?? "unknown")}>
                            {row.memberStatus ?? "unknown"}
                          </Badge>
                          {!DEMO_MODE && (
                            <Badge variant="outline">
                              {row.plan ? planLabel(row.plan) : "unknown"}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.telegramUserId ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{row.telegramBotType ?? "unknown"}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.botUsername ? `@${row.botUsername}` : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.flyMachineId ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.zeaburServiceId ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {row.imageVersion}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(row.instanceStatus)}>
                        {row.instanceStatus}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
