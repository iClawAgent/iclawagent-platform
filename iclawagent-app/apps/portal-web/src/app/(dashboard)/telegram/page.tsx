"use client";

import { useEffect, useState } from "react";
import {
  MessageSquare,
  ExternalLink,
  RefreshCw,
  Link2,
  Trash2,
  Copy,
  Check,
  Bot,
} from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/api";
import { demoDisabledProps } from "@/lib/demo/config";
import { cn } from "@/lib/utils";
import { memberGateMessage } from "@/lib/onboarding";
import type {
  PortalTelegramStatusResponse,
  PortalTelegramLinkResponse,
} from "@iclawagent/shared";

export default function TelegramPage() {
  const [status, setStatus] = useState<PortalTelegramStatusResponse | null>(
    null,
  );
  const [deepLink, setDeepLink] = useState<PortalTelegramLinkResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [byobToken, setByobToken] = useState("");
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function loadStatus() {
    try {
      const s = await api.telegram.status();
      setStatus(s);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  async function handleGenerateLink() {
    setActionLoading("link");
    setMessage(null);
    try {
      const link = await api.telegram.link();
      setDeepLink(link);
    } catch (error) {
      setMessage({ type: "error", text: memberGateMessage(error) ?? "Failed to generate link." });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleSetupByob() {
    if (!byobToken.trim()) return;
    setActionLoading("byob");
    setMessage(null);
    try {
      const result = await api.telegram.setupByob({ botToken: byobToken });
      setMessage({
        type: "success",
        text: `BYOB bot @${result.botUsername} connected successfully!`,
      });
      setByobToken("");
      await loadStatus();
    } catch (error) {
      // D22/E-M: a 403 waitlist_not_approved must never be rendered as
      // "check your bot token" — memberGateMessage is consulted first.
      setMessage({
        type: "error",
        text: memberGateMessage(error) ?? "Failed to setup BYOB. Please check your bot token.",
      });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRemoveByob() {
    setActionLoading("remove");
    setMessage(null);
    try {
      await api.telegram.removeByob();
      setMessage({ type: "success", text: "BYOB bot removed." });
      await loadStatus();
    } catch {
      setMessage({ type: "error", text: "Failed to remove BYOB bot." });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleCopyLink() {
    if (!deepLink) return;
    await navigator.clipboard.writeText(deepLink.deepLinkUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex items-center gap-3 rounded-full border border-border bg-card px-5 py-3 text-sm text-muted-foreground shadow-sm">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Loading...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Telegram"
        description="Connect and manage your Telegram bot integration."
      />

      {message && (
        <div
          className={cn(
            "flex items-start gap-3 rounded-3xl border px-5 py-4 text-sm shadow-sm",
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
              : "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300",
          )}
        >
          <p>{message.text}</p>
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Status
              </p>
              <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                <MessageSquare className="h-7 w-7" />
                Connection Status
              </CardTitle>
            </div>
            <Badge variant={status?.linked ? "success" : "secondary"}>
              {status?.linked ? "Connected" : "Not Connected"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
            <div className="flex flex-wrap items-center gap-4">
              {status?.botUsername && (
                <div className="flex items-center gap-2 text-sm text-slate-700 dark:text-zinc-300">
                  <Bot className="h-4 w-4 text-muted-foreground" />
                  <span>Bot: <span className="font-semibold">@{status.botUsername}</span></span>
                </div>
              )}
              {status?.telegramUserId && (
                <span className="font-mono text-sm text-muted-foreground">
                  User ID: {status.telegramUserId}
                </span>
              )}
              <Badge variant="outline" className="border-slate-200 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                {status?.botType === "byob" ? "BYOB" : "Platform"}
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Connect
              </p>
              <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                <Link2 className="h-7 w-7" />
                Deep Link
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Generate a link to connect your Telegram account. Open the link in
                Telegram and press Start.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {deepLink ? (
            <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70">
              <div className="flex items-center gap-2 text-sm font-semibold text-cyan-900 dark:text-cyan-300">
                <ExternalLink className="h-4 w-4" />
                Deep link
              </div>
              <div className="mt-4 flex items-center gap-2">
                <Input
                  readOnly
                  value={deepLink.deepLinkUrl}
                  className="font-mono text-[13px] border-cyan-200 bg-white dark:border-cyan-800 dark:bg-zinc-900"
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="h-11 w-11"
                  onClick={handleCopyLink}
                >
                  {copied ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button asChild>
                  <a
                    href={deepLink.deepLinkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open in Telegram
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </Button>
                <Button variant="outline" onClick={handleGenerateLink}>
                  Regenerate
                </Button>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Expires: {new Date(deepLink.expiresAt).toLocaleString()}
              </p>
            </div>
          ) : (
            <Button
              onClick={handleGenerateLink}
              disabled={actionLoading === "link"}
              {...demoDisabledProps()}
            >
              {actionLoading === "link"
                ? "Generating..."
                : "Generate Deep Link"}
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Advanced
              </p>
              <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                <Bot className="h-7 w-7" />
                Bring Your Own Bot
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Use your own Telegram bot instead of the platform bot. Enter your
                bot token from @BotFather.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {status?.botType === "byob" ? (
            <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
              <div className="flex items-center gap-3">
                <Badge variant="success">BYOB Active</Badge>
                <span className="text-sm font-semibold text-foreground">@{status.botUsername}</span>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleRemoveByob}
                disabled={actionLoading === "remove"}
                className="mt-4"
              >
                <Trash2 className="h-4 w-4" />
                {actionLoading === "remove"
                  ? "Removing..."
                  : "Remove BYOB Bot"}
              </Button>
            </div>
          ) : (
            <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 space-y-5 dark:border-zinc-700 dark:bg-zinc-800">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                  Bring Your Own Bot
                </div>
                <ol className="space-y-2 text-sm leading-6 text-muted-foreground">
                  <li>1. Create a bot with @BotFather.</li>
                  <li>2. Paste the token below so we can configure the webhook.</li>
                  <li>3. Open the generated deep link and tap Start.</li>
                </ol>
              </div>
              <div className="space-y-2">
                <Label htmlFor="byobToken">BotFather token</Label>
                <Input
                  id="byobToken"
                  type="password"
                  placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                  value={byobToken}
                  onChange={(e) => setByobToken(e.target.value)}
                  className="border-slate-200 bg-white dark:border-zinc-700 dark:bg-zinc-900"
                  {...demoDisabledProps()}
                />
              </div>
              <Button
                onClick={handleSetupByob}
                disabled={!byobToken.trim() || actionLoading === "byob"}
                {...demoDisabledProps()}
              >
                {actionLoading === "byob"
                  ? "Connecting bot..."
                  : "Connect Bot"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
