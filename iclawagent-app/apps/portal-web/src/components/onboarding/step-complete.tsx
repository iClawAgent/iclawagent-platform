"use client";

import Link from "next/link";
import { ArrowRight, ExternalLink, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { SUCCESS_PROMPTS } from "@/lib/onboarding";

interface StepCompleteProps {
  openTelegramUrl: string;
}

export function StepComplete({ openTelegramUrl }: StepCompleteProps) {
  return (
    <Card className="overflow-hidden rounded-[32px] border-emerald-200 bg-white/92 shadow-[0_24px_80px_rgba(15,23,42,0.08)] dark:border-emerald-800 dark:bg-zinc-900/92">
      <CardHeader className="border-b border-emerald-100 bg-emerald-50/70 px-6 py-6 dark:border-emerald-900 dark:bg-emerald-950/70 md:px-8">
        <div className="flex items-start gap-3">
          <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
            <Sparkles className="h-5 w-5 text-emerald-500" />
          </div>
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.26em] text-emerald-700 dark:text-emerald-300">
              Setup complete
            </p>
            <CardTitle className="mt-2 text-3xl tracking-[-0.03em] text-foreground">
              Your AI agent is ready
            </CardTitle>
            <CardDescription className="mt-2 text-base leading-7 text-muted-foreground">
              Telegram is linked and the workspace is prepared. You can start
              with one of these prompts right away.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 px-6 py-6 md:px-8 md:py-8">
        <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
          <ul className="space-y-3 text-sm leading-7 text-slate-700 dark:text-zinc-300">
            {SUCCESS_PROMPTS.map((prompt) => (
              <li key={prompt} className="setup-mono rounded-2xl bg-white px-4 py-3 dark:bg-zinc-900">
                {prompt}
              </li>
            ))}
          </ul>
        </div>

        <div className="sticky bottom-4 z-10 -mx-6 border-t border-slate-200 bg-white/96 px-6 py-4 backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/96 md:static md:mx-0 md:border-t-0 md:bg-transparent md:px-0 md:py-0 md:dark:bg-transparent">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
              Keep Telegram open for the first message, or move to the dashboard
              for advanced controls later.
            </p>
            <div className="flex flex-wrap gap-3">
              {DEMO_MODE ? (
                <Button className="h-11 rounded-2xl px-6" {...demoDisabledProps()}>
                  Open Telegram
                  <ExternalLink className="h-4 w-4" />
                </Button>
              ) : (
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
              <Button asChild variant="outline" className="h-11 rounded-2xl px-6">
                <Link href="/dashboard">
                  Go to Dashboard
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
