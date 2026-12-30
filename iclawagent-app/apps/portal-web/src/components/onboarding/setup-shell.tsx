"use client";

import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import type { SetupMessage } from "@/lib/onboarding";
import { ClawLogo } from "@/components/brand/claw-logo";
import { ThemeToggle } from "@/components/theme-toggle";

interface SetupShellProps {
  children: ReactNode;
  message: SetupMessage | null;
  progressRail: ReactNode;
  title: string;
}

export function SetupShell({
  children,
  message,
  progressRail,
  title,
}: SetupShellProps) {
  return (
    <div className="setup-shell min-h-screen px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <ClawLogo size={28} hue={40} />
            <span
              className="text-lg font-medium text-foreground"
              style={{ fontFamily: "var(--font-fraunces)" }}
            >
              iClawAgent
            </span>
          </div>
          <ThemeToggle />
        </div>

        <div className="mt-10 max-w-2xl md:mt-12">
          <h1
            className="text-4xl tracking-[-0.04em] text-foreground md:text-5xl"
            style={{ fontFamily: "var(--font-fraunces)", fontWeight: 400, lineHeight: "1.06" }}
          >
            <em style={{ fontStyle: "italic" }}>{title}</em>
          </h1>
          <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground md:text-lg">
            Make three decisions.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:mt-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
          {progressRail}

          <div className="space-y-4">
            {message && (
              <div
                className={`flex items-start gap-3 rounded-3xl border px-5 py-4 text-sm shadow-sm ${
                  message.type === "error"
                    ? "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
                    : message.type === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : "border-cyan-200 bg-cyan-50 text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300"
                }`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{message.text}</p>
              </div>
            )}

            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
