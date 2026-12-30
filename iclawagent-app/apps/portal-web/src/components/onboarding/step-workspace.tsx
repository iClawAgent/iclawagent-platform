"use client";

import Link from "next/link";
import { ArrowRight, ExternalLink, RefreshCw, ServerCrash, Sparkles, CheckCircle2, ChevronDown } from "lucide-react";
import type { PortalInstanceResponse, ProvisioningStage, PortalRegionOptionsResponse, InfraProvider, PortalPlacement } from "@iclawagent/shared";
import { PROVIDER_OPTIONS } from "@/lib/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { WorkspaceSetupState } from "@/lib/onboarding";

interface StepWorkspaceProps {
  busyAction: string | null;
  currentInstance: PortalInstanceResponse | null;
  infraProvider: InfraProvider;
  infraRegion: string;
  onCreate: () => void;
  onInfraProviderChange: (val: InfraProvider) => void;
  onInfraRegionChange: (val: string) => void;
  onRetry: () => void;
  openTelegramUrl: string;
  workspaceCopy: {
    description: string;
    title: string;
  };
  workspaceEtaSec: number | null;
  workspaceProgressPercent: number;
  regionOptions: PortalRegionOptionsResponse | PortalPlacement[] | null;
  workspaceStage: ProvisioningStage | null;
  workspaceState: WorkspaceSetupState;
  workspaceStatusMessage: string | null;
}


function statusBadgeVariant(
  workspaceState: WorkspaceSetupState,
): "outline" | "success" | "warning" | "destructive" {
  switch (workspaceState) {
    case "ready":
      return "success";
    case "failed":
      return "destructive";
    case "preparing":
      return "warning";
    default:
      return "outline";
  }
}

function formatStage(stage: ProvisioningStage | null): string {
  switch (stage) {
    case "waiting_for_machine":
      return "Waiting for machine";
    case "patching_config":
      return "Applying config";
    case "onboarding_openclaw":
      return "Starting OpenClaw";
    case "syncing_auth":
      return "Syncing auth";
    case "ready":
      return "Ready";
    case "failed":
      return "Needs retry";
    default:
      return "Preparing workspace";
  }
}

function formatEta(etaSec: number | null): string {
  if (etaSec === null) return "Timing unavailable";
  if (etaSec <= 0) return "Almost done";
  if (etaSec < 60) return `About ${etaSec}s left`;
  return `About ${Math.ceil(etaSec / 60)} min left`;
}

export function StepWorkspace({
  busyAction,
  currentInstance,
  infraProvider,
  infraRegion,
  onCreate,
  onInfraProviderChange,
  onInfraRegionChange,
  onRetry,
  openTelegramUrl,
  regionOptions,
  workspaceCopy,
  workspaceEtaSec,
  workspaceProgressPercent,
  workspaceStage,
  workspaceState,
  workspaceStatusMessage,
}: StepWorkspaceProps) {
  const isRetrying = busyAction === "retry-workspace";
  const isCreating = busyAction === "create-instance";

  return (
    <Card
      id="setup-step-workspace"
      className="overflow-hidden rounded-[32px] border-border bg-card/92 shadow-[0_24px_80px_rgba(15,23,42,0.08)]"
    >
      <CardHeader className="border-b border-border bg-card/80 px-6 py-6 md:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Step 3 of 3
            </p>
            <CardTitle className="mt-2 text-3xl tracking-[-0.03em] text-foreground">
              Prepare your workspace
            </CardTitle>
            <CardDescription className="mt-2 max-w-2xl text-base leading-7 text-muted-foreground">
              This step is status-driven. We keep updating it while the instance
              starts in the background.
            </CardDescription>
          </div>
          <Badge variant={statusBadgeVariant(workspaceState)}>
            {workspaceCopy.title}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 px-6 py-6 md:px-8 md:py-8">
        <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-6 dark:border-zinc-700 dark:bg-zinc-800">
          <div className="flex items-start gap-4">
            <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
              {workspaceState === "failed" ? (
                <ServerCrash className="h-5 w-5 text-red-500" />
              ) : workspaceState === "ready" ? (
                <Sparkles className="h-5 w-5 text-emerald-500" />
              ) : (
                <RefreshCw className="h-5 w-5 animate-spin text-amber-500" />
              )}
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-semibold text-slate-950 dark:text-zinc-50">
                {workspaceCopy.title}
              </h3>
              <p className="max-w-2xl text-sm leading-7 text-slate-600 dark:text-zinc-400">
                {workspaceCopy.description}
              </p>
              <div className="flex flex-wrap gap-3 pt-2 text-sm text-slate-600">
                {currentInstance?.provider && (
                  <span className="setup-mono rounded-full border border-slate-200 bg-white px-3 py-1 text-[13px] uppercase dark:border-zinc-700 dark:bg-zinc-900">
                    {currentInstance.provider}
                  </span>
                )}
                <span className="setup-mono rounded-full border border-slate-200 bg-white px-3 py-1 text-[13px] uppercase dark:border-zinc-700 dark:bg-zinc-900">
                  {currentInstance?.region ?? "tencent-sv"}
                </span>
                <span className="setup-mono rounded-full border border-slate-200 bg-white px-3 py-1 text-[13px] dark:border-zinc-700 dark:bg-zinc-900">
                  {currentInstance?.status ?? "no-instance"}
                </span>
                {currentInstance && (
                  <span className="setup-mono rounded-full border border-slate-200 bg-white px-3 py-1 text-[13px] dark:border-zinc-700 dark:bg-zinc-900">
                    {currentInstance.id.slice(0, 8)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {workspaceState === "waiting" && (
          <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-6 dark:border-cyan-800 dark:bg-cyan-950/70 space-y-6">
            <div className="space-y-4">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Infrastructure Provider
              </h4>
              <div className="grid gap-4 md:grid-cols-2">
                {PROVIDER_OPTIONS.map((option) => {
                  const selected = infraProvider === option.value;
                  return (
                    <div
                      key={option.value}
                      onClick={() => onInfraProviderChange(option.value as InfraProvider)}
                      className={`relative cursor-pointer rounded-2xl border p-4 transition-all ${
                        selected
                          ? "border-cyan-500 bg-white shadow-sm ring-1 ring-cyan-500 dark:bg-zinc-900"
                          : "border-slate-200 bg-white/50 hover:border-slate-300 dark:border-zinc-700 dark:bg-zinc-800/50"
                      }`}
                    >
                      {option.recommended && (
                        <span className="absolute -top-2.5 right-4 rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-semibold text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300">
                          Recommended
                        </span>
                      )}
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <p
                            className={`font-semibold ${selected ? "text-cyan-900 dark:text-cyan-100" : "text-slate-900 dark:text-zinc-100"}`}
                          >
                            {option.title}
                          </p>
                          <p className="text-sm leading-snug text-slate-500 dark:text-zinc-400">
                            {option.description}
                          </p>
                        </div>
                        <div
                          className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? "border-cyan-500 bg-cyan-500"
                              : "border-slate-300 dark:border-zinc-600"
                          }`}
                        >
                          {selected && <CheckCircle2 className="h-3 w-3 text-white" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {regionOptions && (
              <div className="space-y-4">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Select Region
                </h4>
                <div className="relative">
                  {Array.isArray(regionOptions) ? (
                    // New Phase 2 format: PortalPlacement[]
                    <>
                      {regionOptions.length === 0 ||
                      !regionOptions.some((r: PortalPlacement) => r.available) ? (
                        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          No workspace capacity available right now — please contact support.
                        </div>
                      ) : (
                        <select
                          value={infraRegion}
                          onChange={(e) => onInfraRegionChange(e.target.value)}
                          className="w-full appearance-none rounded-xl border border-slate-200 bg-white px-4 py-3 pr-10 text-sm outline-none transition-colors focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        >
                          <option value="">No preference (auto-balance)</option>
                          {regionOptions.map((r: PortalPlacement) => (
                            <option
                              key={r.code}
                              value={r.code}
                              disabled={!r.available}
                            >
                              {r.label} ({r.cloud})
                              {!r.available ? " — Full" : ""}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  ) : (
                    // Legacy format: PortalRegionOptionsResponse
                    <select
                      value={infraRegion}
                      onChange={(e) => onInfraRegionChange(e.target.value)}
                      className="w-full appearance-none rounded-xl border border-slate-200 bg-white px-4 py-3 pr-10 text-sm outline-none transition-colors focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    >
                      {(regionOptions as PortalRegionOptionsResponse)[infraProvider]?.map((r: any) => (
                        <option key={r.code} value={r.code}>
                          {r.label} ({r.cloud})
                        </option>
                      ))}
                    </select>
                  )}
                  <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                </div>
              </div>
            )}

            <div className="pt-2">
              <Button
                onClick={onCreate}
                disabled={
                  isCreating ||
                  (Array.isArray(regionOptions) &&
                    (regionOptions.length === 0 ||
                      !regionOptions.some((r: PortalPlacement) => r.available)))
                }
                className="h-11 rounded-2xl px-8"
              >
                {isCreating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Creating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Create OpenClaw Instance
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {workspaceState === "preparing" && (
          <div
            aria-live="polite"
            className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70"
          >
            <div className="flex items-center justify-between gap-4 text-sm font-semibold text-cyan-900 dark:text-cyan-300">
              <span>{formatStage(workspaceStage)}</span>
              <span className="setup-mono">{workspaceProgressPercent}%</span>
            </div>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-white dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,#06b6d4,#14b8a6)] transition-[width] duration-500"
                style={{ width: `${workspaceProgressPercent}%` }}
              />
            </div>
            <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-zinc-300">
              {workspaceStatusMessage ?? workspaceCopy.description}
            </p>
            <p className="mt-2 text-xs uppercase tracking-[0.2em] text-slate-500 dark:text-zinc-400">
              {formatEta(workspaceEtaSec)}
            </p>
          </div>
        )}

        {workspaceState === "preparing" && (
          <div className="rounded-[28px] border border-amber-200 bg-amber-50 p-5 text-sm leading-7 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
            Usually this takes about 30 to 90 seconds. First cold starts can run
            longer, so you can open Telegram now and we will keep moving this
            step forward automatically.
          </div>
        )}

        {workspaceState === "failed" && (
          <div className="rounded-[28px] border border-red-200 bg-red-50 p-5 text-sm leading-7 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            Provisioning stopped before the workspace became usable. Retry to
            destroy the failed instance and request a fresh one.
          </div>
        )}

        <div className="sticky bottom-4 z-10 -mx-6 border-t border-slate-200 bg-white/96 px-6 py-4 backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/96 md:static md:mx-0 md:border-t-0 md:bg-transparent md:px-0 md:py-0 md:dark:bg-transparent">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
              {workspaceState === "failed"
                ? "Retrying is safe here and keeps the rest of your setup choices."
                : workspaceState === "ready"
                  ? "Your workspace is ready. Open Telegram or head to the dashboard."
                  : "The page keeps polling automatically while the workspace is warming up."}
            </p>
            <div className="flex flex-wrap gap-3">
              {workspaceState === "failed" ? (
                <Button
                  onClick={onRetry}
                  disabled={isRetrying}
                  className="h-11 rounded-2xl px-6"
                >
                  {isRetrying ? "Retrying..." : "Retry Workspace"}
                </Button>
              ) : (
                <>
                  <Button asChild className="h-11 rounded-2xl px-6">
                    <a
                      href={openTelegramUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open Telegram
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </Button>
                  {workspaceState === "ready" && (
                    <Button
                      asChild
                      variant="outline"
                      className="h-11 rounded-2xl px-6"
                    >
                      <Link href="/dashboard">
                        Go to Dashboard
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
