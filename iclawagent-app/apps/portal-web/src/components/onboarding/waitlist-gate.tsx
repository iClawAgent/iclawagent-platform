"use client";

import { Clock3, Sparkles } from "lucide-react";
import type { PortalWaitlistApplyResponse, PortalWaitlistStatus } from "@iclawagent/shared";
import { ClawLogo } from "@/components/brand/claw-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { JoinWaitlistButton } from "@/components/waitlist/join-waitlist-button";

export interface WaitlistGateProps {
  status: PortalWaitlistStatus;
  onApplied: (next: PortalWaitlistApplyResponse) => void;
}

/**
 * `/setup`'s apply / pending screen, rendered by `<SetupGate />` (D20) when
 * `resolveWaitlistGate` is `"gate-apply"` or `"gate-pending"` — i.e. anytime
 * `status !== "approved"` while the flag is on. Mounted above
 * `useOnboarding()` entirely (never inside `<SetupExperience />`), so a
 * non-approved member never triggers the wizard's auto-provision effect.
 */
export function WaitlistGate({ status, onApplied }: WaitlistGateProps) {
  const pending = status === "pending";

  return (
    <div className="setup-shell flex min-h-screen items-center justify-center px-4 py-6 md:px-8 md:py-10">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex items-center justify-between gap-4">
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

        <Card className="border-slate-200 bg-white/92 shadow-[0_24px_80px_rgba(15,23,42,0.08)] dark:border-zinc-700 dark:bg-zinc-900/92">
          <CardHeader>
            <div className="flex items-start gap-3">
              <div className="rounded-2xl bg-slate-100 p-3 dark:bg-zinc-800">
                {pending ? (
                  <Clock3 className="h-5 w-5 text-slate-500 dark:text-zinc-400" />
                ) : (
                  <Sparkles className="h-5 w-5 text-slate-500 dark:text-zinc-400" />
                )}
              </div>
              <div>
                <CardTitle>{pending ? "Access requested — waiting for approval" : "Request access"}</CardTitle>
                <CardDescription className="mt-2">
                  {pending
                    ? "We'll let you know once an admin approves your account. You can check back here anytime."
                    : "New members need admin approval before setup. Request access and an admin will review your account soon."}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <JoinWaitlistButton status={status} onApplied={onApplied} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
