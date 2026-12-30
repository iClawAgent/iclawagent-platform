"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import type { GogAuthMode, GogService } from "@iclawagent/shared";
import type { GogUiState } from "./use-gog-setup";

const ALL_SERVICES: GogService[] = ["gmail", "calendar", "drive", "contacts", "sheets", "docs"];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  uiState: GogUiState;
  onSetup: (params: {
    accountEmail: string;
    authMode: GogAuthMode;
    services: GogService[];
    oauthClientJson?: unknown;
  }) => void;
  onOauthComplete: (redirectUrl: string) => void;
  onDisconnect: () => void;
  isSubmitting: boolean;
  error: string | null;
  authorizationUrl: string | null;
  expiresAt: string | null;
  accountEmail: string | null;
}

export function GogSetupDialog({
  open,
  onOpenChange,
  uiState,
  onSetup,
  onOauthComplete,
  onDisconnect,
  isSubmitting,
  error,
  authorizationUrl,
  expiresAt,
  accountEmail,
}: Props) {
  const [email, setEmail] = useState("");
  const [authMode, setAuthMode] = useState<GogAuthMode>("oauth");
  const [services, setServices] = useState<GogService[]>(ALL_SERVICES);
  const [oauthClientText, setOauthClientText] = useState("");
  const [redirectUrl, setRedirectUrl] = useState("");
  // P3: local JSON parse error — separate from the parent `error` prop to avoid colliding with
  // the top-level error banner. Cleared on textarea edit; does not call onSetup on parse failure.
  const [jsonError, setJsonError] = useState<string | null>(null);

  function toggleService(s: GogService) {
    setServices((prev) => prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]);
  }

  function handleSetup() {
    let oauthClientJson: unknown;
    if (authMode === "oauth") {
      try {
        oauthClientJson = JSON.parse(oauthClientText);
        setJsonError(null);
      } catch {
        setJsonError("Invalid JSON — please paste the full contents of your OAuth client JSON file.");
        return;
      }
    }
    onSetup({
      accountEmail: email,
      authMode,
      services,
      oauthClientJson,
    });
  }

  const isSetupForm =
    uiState === "not_installed" ||
    uiState === "installing_binary" ||
    uiState === "needs_setup" ||
    uiState === "verification_failed" ||
    uiState === "disconnected";
  const isPendingOauth = uiState === "pending_oauth";
  const isConnected = uiState === "connected";
  const isInstalling = uiState === "installing_binary" || isSubmitting;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isConnected ? "Google (gog) — Connected" : "Set up Google (gog) skill"}
          </DialogTitle>
          <DialogDescription>
            {isConnected
              ? `Connected as ${accountEmail ?? "unknown"}`
              : "Connect your Google account to enable Gmail, Calendar, Drive, and more."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
            {error}
          </div>
        )}

        {isSetupForm && (
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="gog-email">Account email</Label>
              <Input
                id="gog-email"
                type="email"
                placeholder="you@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isInstalling}
              />
            </div>

            <div className="space-y-1">
              <Label>Auth mode</Label>
              <select
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
                value={authMode}
                onChange={(e) => setAuthMode(e.target.value as GogAuthMode)}
                disabled={isInstalling}
              >
                <option value="oauth">OAuth (recommended)</option>
                <option value="service_account" disabled>Service account (Phase 2)</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label>Services</Label>
              <div className="flex flex-wrap gap-2">
                {ALL_SERVICES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleService(s)}
                    disabled={isInstalling}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${
                      services.includes(s)
                        ? "border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-900/20 dark:text-blue-300"
                        : "border-slate-200 bg-white text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {authMode === "oauth" && (
              <div className="space-y-1">
                <Label htmlFor="gog-client-json">OAuth client JSON</Label>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Paste the contents of your Google Cloud Desktop OAuth client JSON file.
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">Don&apos;t have this file yet? Follow the setup guide on this page.</p>
                <textarea
                  id="gog-client-json"
                  rows={4}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-mono dark:border-zinc-700 dark:bg-zinc-900"
                  placeholder='{"installed":{"client_id":"..."}}'
                  value={oauthClientText}
                  onChange={(e) => { setOauthClientText(e.target.value); setJsonError(null); }}
                  disabled={isInstalling}
                />
                {jsonError && (
                  <p className="text-xs text-red-600 dark:text-red-400">{jsonError}</p>
                )}
              </div>
            )}
          </div>
        )}

        {isPendingOauth && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-zinc-300">
              Open the link below in your browser and complete the Google authorization. Then paste the full redirect URL here.
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Expand the setup guide on this page and follow Step 9 to find the redirect URL.</p>
            {authorizationUrl && (
              <a
                href={authorizationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block break-all text-xs text-blue-600 underline dark:text-blue-400"
              >
                {authorizationUrl}
              </a>
            )}
            {expiresAt && (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Expires at: {new Date(expiresAt).toLocaleTimeString()}
              </p>
            )}
            <div className="space-y-1">
              <Label htmlFor="gog-redirect-url">Redirect URL (paste from browser)</Label>
              <Input
                id="gog-redirect-url"
                placeholder="http://127.0.0.1:…/?state=…&code=…"
                value={redirectUrl}
                onChange={(e) => setRedirectUrl(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
          </div>
        )}

        {isConnected && (
          <p className="text-sm text-emerald-700 dark:text-emerald-300">
            Google skill is active and connected.
          </p>
        )}

        <DialogFooter>
          {isSetupForm && (
            <Button onClick={handleSetup} disabled={isInstalling || !email || services.length === 0}>
              {isInstalling && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isInstalling ? "Setting up..." : "Set up"}
            </Button>
          )}
          {isPendingOauth && (
            <Button onClick={() => onOauthComplete(redirectUrl)} disabled={isSubmitting || !redirectUrl}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Complete authorization
            </Button>
          )}
          {isConnected && (
            <Button variant="destructive" onClick={onDisconnect} disabled={isSubmitting}>
              Disconnect
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
