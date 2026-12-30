"use client";

import { Bot, Check, Copy, ExternalLink, MessageSquare, RefreshCw } from "lucide-react";
import type { BotType, PortalTelegramLinkResponse, PortalTelegramStatusResponse } from "@iclawagent/shared";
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
import { demoDisabledProps } from "@/lib/demo/config";
import { TELEGRAM_MODE_OPTIONS } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

interface StepTelegramProps {
  botUsername: string;
  busyAction: string | null;
  byobToken: string;
  copiedLink: boolean;
  deepLink: PortalTelegramLinkResponse | null;
  onByobTokenChange: (value: string) => void;
  onCopyLink: () => void;
  onRegenerateLink: () => void;
  onSelectMode: (value: BotType) => void;
  onSetupByob: () => void;
  openTelegramUrl: string;
  telegram: PortalTelegramStatusResponse | null;
  telegramMode: BotType;
}

export function StepTelegram({
  botUsername,
  busyAction,
  byobToken,
  copiedLink,
  deepLink,
  onByobTokenChange,
  onCopyLink,
  onRegenerateLink,
  onSelectMode,
  onSetupByob,
  openTelegramUrl,
  telegram,
  telegramMode,
}: StepTelegramProps) {
  const isBusy =
    busyAction === "setup-byob" || busyAction === "regenerate-link";

  return (
    <Card
      id="setup-step-telegram"
      className="overflow-hidden rounded-[32px] border-border bg-card/92 shadow-[0_24px_80px_rgba(15,23,42,0.08)]"
    >
      <CardHeader className="border-b border-border bg-card/80 px-6 py-6 md:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Step 2 of 3
            </p>
            <CardTitle className="mt-2 text-3xl tracking-[-0.03em] text-foreground">
              Connect Telegram
            </CardTitle>
            <CardDescription className="mt-2 max-w-2xl text-base leading-7 text-muted-foreground">
              Choose the fastest bot path for you. We will generate the deep
              link automatically and keep checking for Telegram confirmation.
            </CardDescription>
          </div>
          <Badge
            variant={telegram?.linked ? "success" : "outline"}
            className={cn(
              telegram?.linked
                ? ""
                : "border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
            )}
          >
            {telegram?.linked ? "Telegram linked" : "Awaiting link"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 px-6 py-6 md:px-8 md:py-8">
        <div className="grid gap-4 xl:grid-cols-2">
          {TELEGRAM_MODE_OPTIONS.map((option) => {
            const selected = telegramMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onSelectMode(option.value)}
                className={cn(
                  "rounded-[28px] border p-5 text-left transition-all",
                  selected
                    ? "border-cyan-300 bg-cyan-50 shadow-[0_18px_40px_rgba(8,145,178,0.12)] dark:border-cyan-700 dark:bg-cyan-950"
                    : "border-border bg-card hover:border-cyan-200 hover:bg-cyan-50/50 dark:hover:border-cyan-800 dark:hover:bg-cyan-950/50",
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    {option.eyebrow && (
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

        <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
          {telegramMode === "platform" ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Bot className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    Official bot
                  </p>
                  <p className="setup-mono text-sm text-slate-600 dark:text-zinc-400">
                    @{botUsername}
                  </p>
                </div>
              </div>
              <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
                This is the fastest path. Open the deep link in Telegram and tap
                Start once.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  <MessageSquare className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
                  Bring Your Own Bot
                </div>
                <ol className="space-y-2 text-sm leading-6 text-slate-600 dark:text-zinc-400">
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
                  onChange={(event) => onByobTokenChange(event.target.value)}
                  className="h-11 rounded-2xl border-slate-200 bg-white dark:border-zinc-700 dark:bg-zinc-900"
                  {...demoDisabledProps()}
                />
              </div>

              <Button
                onClick={onSetupByob}
                disabled={!byobToken.trim() || busyAction === "setup-byob"}
                className="h-11 rounded-2xl px-6"
                {...demoDisabledProps()}
              >
                {busyAction === "setup-byob" ? "Connecting bot..." : "Connect Bot"}
              </Button>
            </div>
          )}
        </div>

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
                  className="setup-mono h-11 rounded-2xl border-cyan-200 bg-white text-[13px] dark:border-cyan-800 dark:bg-zinc-900"
              />
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-2xl"
                onClick={onCopyLink}
              >
                {copiedLink ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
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
              <Button
                variant="outline"
                className="h-11 rounded-2xl px-6"
                onClick={onRegenerateLink}
                disabled={isBusy}
              >
                {busyAction === "regenerate-link" ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Regenerating
                  </>
                ) : (
                  "Regenerate"
                )}
              </Button>
              <span className="text-sm text-slate-600 dark:text-zinc-400">
                Waiting for Telegram confirmation. This page refreshes itself.
              </span>
            </div>
          </div>
        ) : telegramMode === "platform" ? (
          <div className="rounded-[24px] border border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
            {busyAction === "regenerate-link" ? (
              <div className="flex items-center gap-3">
                <RefreshCw className="h-4 w-4 animate-spin text-slate-500 dark:text-zinc-400" />
                Preparing your deep link...
              </div>
            ) : (
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <span>
                  Your deep link will appear here automatically. If it does not,
                  generate it manually.
                </span>
                <Button
                  variant="outline"
                  className="h-10 rounded-2xl px-4"
                  onClick={onRegenerateLink}
                  {...demoDisabledProps()}
                >
                  Generate Deep Link
                </Button>
              </div>
            )}
          </div>
        ) : null}

        <div className="sticky bottom-4 z-10 -mx-6 border-t border-slate-200 bg-white/96 px-6 py-4 backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/96 md:static md:mx-0 md:border-t-0 md:bg-transparent md:px-0 md:py-0 md:dark:bg-transparent">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
              {telegram?.linked
                ? "Telegram is already linked. You can move on as soon as the workspace is ready."
                : "Tap the Telegram deep link. We will move you forward automatically once the link is confirmed."}
            </p>
            {deepLink && (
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
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
