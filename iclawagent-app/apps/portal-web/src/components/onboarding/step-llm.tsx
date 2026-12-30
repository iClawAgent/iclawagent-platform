"use client";

import { Copy, Eye, EyeOff, KeyRound, Link2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { AUTH_MODE_OPTIONS, computeCodexUiPhase } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import type {
  DeviceCodeStartResponse,
  PortalMemberConfigResponse,
} from "@iclawagent/shared";

const VISIBLE_AUTH_MODES = AUTH_MODE_OPTIONS.filter(
  (option) => !(DEMO_MODE && option.value === "codex_oauth"),
);

interface StepLlmProps {
  apiKey: string;
  authMode: string;
  busyAction: string | null;
  codexOAuthStatus: "connected" | "disconnected";
  codexSyncTimedOut: boolean;
  config: PortalMemberConfigResponse | null;
  copiedCode: boolean;
  deviceCodeCountdown: number;
  deviceCodeData: DeviceCodeStartResponse | null;
  onApiKeyChange: (value: string) => void;
  onAuthModeChange: (value: string) => void;
  onCheckCodexStatus: () => void;
  onCopyVerificationCode: () => void;
  onSave: () => void;
  onToggleApiKey: () => void;
  showApiKey: boolean;
  syncingCodex: boolean;
  waitingForCodexSync: boolean;
}

function SyncingCodexPanel({ variant }: { variant: "post-auth" | "long-wait" }) {
  const label =
    variant === "post-auth"
      ? "Syncing your OpenAI account with the workspace…"
      : "Still syncing your OpenAI account — this can take up to a minute.";
  return (
    <div
      className="mt-4 flex items-center gap-3 rounded-2xl border border-cyan-200 bg-white px-4 py-3 text-sm text-slate-700 dark:border-cyan-800 dark:bg-zinc-900 dark:text-zinc-300"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-4 w-4 animate-spin text-cyan-600 dark:text-cyan-300" />
      <span>{label}</span>
    </div>
  );
}

function saveButtonLabel(
  authMode: string,
  busyAction: string | null,
  deviceCodeData: DeviceCodeStartResponse | null,
): string {
  if (busyAction === "save-llm") {
    return authMode === "codex_oauth" ? "Starting verification..." : "Saving...";
  }
  if (busyAction === "start-device-code") {
    return "Preparing verification...";
  }
  if (authMode === "codex_oauth" && deviceCodeData) {
    return "Restart verification";
  }
  return authMode === "codex_oauth"
    ? "Save & Start Verification"
    : "Save & Continue";
}

export function StepLlm({
  apiKey,
  authMode,
  busyAction,
  codexOAuthStatus,
  codexSyncTimedOut,
  config,
  copiedCode,
  deviceCodeCountdown,
  deviceCodeData,
  onApiKeyChange,
  onAuthModeChange,
  onCheckCodexStatus,
  onCopyVerificationCode,
  onSave,
  onToggleApiKey,
  showApiKey,
  syncingCodex,
  waitingForCodexSync,
}: StepLlmProps) {
  const codexPhase = computeCodexUiPhase({
    codexOAuthStatus,
    deviceCodeData,
    syncingCodex,
    waitingForCodexSync,
    codexSyncTimedOut,
  });

  return (
    <Card
      id="setup-step-llm"
      className="overflow-hidden rounded-[32px] border-border bg-card/92 shadow-[0_24px_80px_rgba(15,23,42,0.08)]"
    >
      <CardHeader className="border-b border-border bg-card/80 px-6 py-6 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Step 1 of 3
            </p>
            <CardTitle className="mt-2 text-3xl tracking-[-0.03em] text-foreground">
              Choose AI access
            </CardTitle>
            <CardDescription className="mt-2 max-w-2xl text-base leading-7 text-muted-foreground">
              Pick how your agent should authenticate with AI providers.
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className="border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300"
          >
            One primary decision
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 px-6 py-6 md:px-8 md:py-8">
        <div className="grid gap-4 xl:grid-cols-3">
          {VISIBLE_AUTH_MODES.map((option) => {
            const selected = authMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onAuthModeChange(option.value)}
                className={cn(
                  "rounded-[28px] border p-5 text-left transition-all",
                  selected
                    ? "border-cyan-300 bg-cyan-50 shadow-[0_18px_40px_rgba(8,145,178,0.12)] dark:border-cyan-700 dark:bg-cyan-950"
                    : "border-border bg-card hover:border-cyan-200 hover:bg-cyan-50/50 dark:hover:border-cyan-800 dark:hover:bg-cyan-950/50",
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    {"eyebrow" in option && option.eyebrow && (
                      <span className="text-xs font-semibold uppercase tracking-[0.24em] text-cyan-700 dark:text-cyan-300">
                        {option.eyebrow}
                      </span>
                    )}
                    <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-zinc-100">
                      {option.title}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded-full border",
                      selected
                        ? "border-cyan-300 bg-white text-cyan-700 dark:border-cyan-700 dark:bg-zinc-900"
                        : "border-slate-200 text-slate-400 dark:border-zinc-600 dark:text-zinc-500",
                    )}
                  >
                    <span
                      className={cn(
                        "h-2.5 w-2.5 rounded-full transition-colors",
                        selected ? "bg-cyan-600 dark:bg-cyan-400" : "bg-transparent",
                      )}
                    />
                  </span>
                </div>
                <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-zinc-400">
                  {option.description}
                </p>
              </button>
            );
          })}
        </div>

        {authMode === "api_key" && (
          <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
            <div className="flex items-center gap-3">
              <KeyRound className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
              <Badge
                variant={
                  config?.llmApiKeyStatus === "set" ? "success" : "secondary"
                }
              >
                {config?.llmApiKeyStatus === "set"
                  ? "Key already stored"
                  : "No key stored yet"}
              </Badge>
            </div>

            <div className="mt-4 space-y-2">
              <Label htmlFor="llmApiKey">API key</Label>
              <div className="relative">
                <Input
                  id="llmApiKey"
                  type={showApiKey ? "text" : "password"}
                  placeholder="Paste your provider API key"
                  value={apiKey}
                  onChange={(event) => onApiKeyChange(event.target.value)}
                  className="h-11 rounded-2xl border-slate-200 pr-11 dark:border-zinc-700"
                  {...demoDisabledProps()}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1 h-9 w-9 rounded-xl"
                  onClick={onToggleApiKey}
                >
                  {showApiKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </Button>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Leave this blank only if you already stored a valid key before.
              </p>
            </div>
          </div>
        )}

        {authMode === "codex_oauth" && (
          <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70">
            <div className="flex items-center gap-2 text-cyan-800 dark:text-cyan-300">
              <Link2 className="h-4 w-4" />
              <span className="text-sm font-semibold">OpenAI verification</span>
              {codexPhase === "connected" && (
                <Badge variant="success" className="ml-auto">Connected</Badge>
              )}
            </div>

            {codexPhase === "connected" ? (
              <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-zinc-300">
                Your OpenAI account is connected to this workspace. Continue to Telegram when ready.
              </p>
            ) : codexPhase === "device-code" ? (
              <div className="mt-4 space-y-4">
                <p className="text-sm leading-6 text-slate-700 dark:text-zinc-300">
                  Open the verification page and enter this code. Once you authorize,
                  it may take up to a minute for the connection to sync — stay on this
                  page and we will update automatically.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <code className="setup-mono rounded-2xl border border-cyan-200 bg-white px-4 py-3 text-lg font-semibold tracking-[0.26em] text-slate-900 dark:border-cyan-800 dark:bg-zinc-900 dark:text-zinc-100">
                    {deviceCodeData!.userCode}
                  </code>
                  <Button variant="outline" onClick={onCopyVerificationCode}>
                    <Copy className="h-4 w-4" />
                    {copiedCode ? "Copied" : "Copy"}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button asChild>
                    <a
                      href={deviceCodeData!.verificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Link2 className="h-4 w-4" />
                      Open OpenAI Verification
                    </a>
                  </Button>
                  <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-zinc-400">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Waiting for confirmation ({Math.floor(deviceCodeCountdown / 60)}:
                    {String(deviceCodeCountdown % 60).padStart(2, "0")} left)
                  </div>
                </div>
              </div>
            ) : codexPhase === "syncing-post-auth" ? (
              <SyncingCodexPanel variant="post-auth" />
            ) : codexPhase === "syncing-long-wait" ? (
              <SyncingCodexPanel variant="long-wait" />
            ) : codexPhase === "timed-out" ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm leading-6 text-slate-700 dark:text-zinc-300">
                  We have not seen the workspace finish syncing yet. Check the status manually:
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onCheckCodexStatus}
                  disabled={busyAction !== null}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", busyAction === "check-codex-status" && "animate-spin")} />
                  {busyAction === "check-codex-status" ? "Checking…" : "Check connection status"}
                </Button>
              </div>
            ) : (
              <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-zinc-300">
                Save this step first. Once the workspace is ready enough, we will start
                the OpenAI device-code flow here automatically.
              </p>
            )}
          </div>
        )}

        <div className="sticky bottom-4 z-10 -mx-6 border-t border-slate-200 bg-white/96 px-6 py-4 backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/96 md:static md:mx-0 md:border-t-0 md:bg-transparent md:px-0 md:py-0 md:dark:bg-transparent">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
              Your AI access choice will be saved. Create the workspace from
              Step 3 when ready.
            </p>
            <Button
              onClick={onSave}
              disabled={busyAction === "save-llm"}
              className="h-11 rounded-2xl px-6"
              {...demoDisabledProps()}
            >
              {saveButtonLabel(authMode, busyAction, deviceCodeData)}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
