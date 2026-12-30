"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { GogSetupDialog } from "@/components/skills/gog-setup-dialog";
import { GogSetupGuide } from "@/components/skills/gog-setup-guide";
import { demoDisabledProps } from "@/lib/demo/config";
import { useGogSetup } from "@/components/skills/use-gog-setup";

function statusLabel(uiState: string) {
  if (uiState === "connected") return "Connected";
  if (uiState === "pending_oauth") return "Authorization pending";
  if (uiState === "installing_binary") return "Setting up";
  if (uiState === "verification_failed") return "Needs attention";
  return "Not connected";
}

export default function GooglePage() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const gog = useGogSetup();

  useEffect(() => {
    let active = true;

    async function loadStatus() {
      setLoadingStatus(true);
      await gog.refreshStatus();
      if (active) setLoadingStatus(false);
    }

    void loadStatus();
    return () => {
      active = false;
    };
  }, [gog.refreshStatus]);

  const isConnected = gog.uiState === "connected";
  const isPending = gog.uiState === "pending_oauth";
  const isBusy = loadingStatus || gog.isSubmitting || gog.uiState === "installing_binary";

  function handleOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) {
      gog.reset();
      setLoadingStatus(true);
      void gog.refreshStatus().finally(() => setLoadingStatus(false));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google"
        description="Connect Google services for the gog skill."
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Skill connection
              </p>
              <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                <Mail className="h-7 w-7" />
                Google Services
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Connect a personal Google account so your agent can use Gmail,
                Calendar, Drive, Contacts, Docs, and Sheets through gog.
              </CardDescription>
            </div>
            <Badge variant={isConnected ? "default" : "secondary"}>
              {loadingStatus ? "Checking..." : statusLabel(gog.uiState)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {gog.error && (
            <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{gog.error}</p>
            </div>
          )}

          {isConnected && (
            <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Google skill is connected
                {gog.accountEmail ? ` as ${gog.accountEmail}` : ""}.
              </p>
            </div>
          )}

          {isPending && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
              Complete the pending Google authorization to finish setup.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => setDialogOpen(true)}
              disabled={isBusy}
              {...demoDisabledProps()}
            >
              {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              {isConnected ? "Manage Connection" : "Connect Google"}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setLoadingStatus(true);
                void gog.refreshStatus().finally(() => setLoadingStatus(false));
              }}
              disabled={loadingStatus}
              title="Refresh status"
            >
              <RefreshCw
                className={`h-4 w-4 ${loadingStatus ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </CardContent>
      </Card>

      <GogSetupGuide />

      <GogSetupDialog
        open={dialogOpen}
        onOpenChange={handleOpenChange}
        uiState={gog.uiState}
        onSetup={gog.setup}
        onOauthComplete={gog.oauthComplete}
        onDisconnect={gog.disconnect}
        isSubmitting={gog.isSubmitting}
        error={gog.error}
        authorizationUrl={gog.authorizationUrl}
        expiresAt={gog.expiresAt}
        accountEmail={gog.accountEmail}
      />
    </div>
  );
}
