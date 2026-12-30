"use client";

import { useEffect, useState } from "react";
import { RefreshCw, LinkIcon, Unlink } from "lucide-react";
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
import { Separator } from "@/components/ui/separator";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { demoDisabledProps } from "@/lib/demo/disabled";
import { formatDateTime, statusBadgeVariant } from "@/lib/utils";
import type {
  BackofficeBotBindingItem,
  BackofficeDeepLinkItem,
} from "@iclawagent/shared";

export default function BotsPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [bindings, setBindings] = useState<BackofficeBotBindingItem[] | null>(
    null,
  );
  const [deepLinks, setDeepLinks] = useState<BackofficeDeepLinkItem[] | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  async function fetchData() {
    setLoading(true);
    try {
      const [b, d] = await Promise.all([
        api.bots.listBindings(),
        api.bots.listDeepLinks(),
      ]);
      setBindings(b);
      setDeepLinks(d);
    } catch (err) {
      console.error("Failed to load bots:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (admin) fetchData();
  }, [admin]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api.bots.revokeBinding(revokeTarget);
      setRevokeTarget(null);
      await fetchData();
    } catch (err) {
      console.error("Revoke failed:", err);
    } finally {
      setRevoking(false);
    }
  }

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const activeBindings =
    bindings?.filter((b) => b.status === "active").length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">BYOB Bots</h1>
          <p className="text-muted-foreground">
            Manage Bring-Your-Own-Bot bindings and deep links.
          </p>
        </div>
        <Button variant="outline" onClick={fetchData} className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">
              Total Bindings
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{bindings?.length ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Active</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-500">
              {activeBindings}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Deep Links</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{deepLinks?.length ?? 0}</div>
          </CardContent>
        </Card>
      </div>

      {/* BYOB Bindings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <LinkIcon className="h-4 w-4" />
            Bot Bindings
          </CardTitle>
          <CardDescription>All BYOB bot bindings across members</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bot Username</TableHead>
                <TableHead>Member</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {bindings?.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No BYOB bindings found.
                  </TableCell>
                </TableRow>
              ) : (
                bindings?.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">
                      @{b.botUsername}
                    </TableCell>
                    <TableCell className="text-sm">
                      {b.memberEmail}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(b.status)}>
                        {b.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(b.createdAt)}
                    </TableCell>
                    <TableCell>
                      {b.status === "active" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gap-1 text-destructive hover:text-destructive"
                          onClick={() => setRevokeTarget(b.id)}
                          {...demoDisabledProps()}
                        >
                          <Unlink className="h-3 w-3" />
                          Revoke
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Separator />

      {/* Deep Links */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Deep Links</CardTitle>
          <CardDescription>Recent deep link tokens for bot binding</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Token</TableHead>
                <TableHead>Bot Username</TableHead>
                <TableHead>Bot Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deepLinks?.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No deep links found.
                  </TableCell>
                </TableRow>
              ) : (
                deepLinks?.map((dl) => (
                  <TableRow key={dl.id}>
                    <TableCell className="font-mono text-xs">
                      {dl.token.slice(0, 12)}...
                    </TableCell>
                    <TableCell>@{dl.botUsername}</TableCell>
                    <TableCell className="capitalize">{dl.botType}</TableCell>
                    <TableCell>
                      <Badge
                        variant={dl.expired ? "destructive" : "success"}
                      >
                        {dl.expired ? "Expired" : "Active"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(dl.expiresAt)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(dl.createdAt)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Revoke Confirmation Dialog */}
      <Dialog
        open={!!revokeTarget}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke BYOB Binding</DialogTitle>
            <DialogDescription>
              This will disconnect the BYOB bot and revert the member to the
              platform bot. Are you sure?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRevokeTarget(null)}
              disabled={revoking}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleRevoke}
              disabled={revoking}
            >
              {revoking ? "Revoking..." : "Revoke"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
