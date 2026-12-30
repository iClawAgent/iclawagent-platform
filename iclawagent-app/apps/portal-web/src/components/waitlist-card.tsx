"use client";

import { Sparkles } from "lucide-react";
import type { PortalAuthMeResponse, PortalWaitlistApplyResponse } from "@iclawagent/shared";
import { resolveWaitlistGate } from "@/lib/onboarding";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { JoinWaitlistButton } from "@/components/waitlist/join-waitlist-button";

export interface WaitlistCardProps {
  member: PortalAuthMeResponse;
  onApplied: (next: PortalWaitlistApplyResponse) => void;
}

/**
 * Dashboard waitlist card (§5). The caller must not render this when
 * `member === null` (E-K) — a card telling the member to join a waitlist
 * whose status could not be read is worse than nothing, and its own CTA
 * would immediately 404/500. This component itself hides once the gate
 * resolves to `"open"`.
 */
export function WaitlistCard({ member, onApplied }: WaitlistCardProps) {
  const gate = resolveWaitlistGate({ enabled: member.waitlistEnabled, status: member.waitlistStatus });
  if (gate === "open") return null;

  const pending = member.waitlistStatus === "pending";

  return (
    <Card className="border-dashed border-border">
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
            <Sparkles className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div>
            <CardTitle className="text-lg">
              {pending ? "Access requested — waiting for approval" : "Request access to create a workspace"}
            </CardTitle>
            <CardDescription>
              {pending
                ? "We'll let you know once an admin approves your account. Everything else here stays available in the meantime."
                : "Creating a workspace currently requires admin approval. Request access and an admin will review your account soon."}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <JoinWaitlistButton status={member.waitlistStatus} onApplied={onApplied} />
      </CardContent>
    </Card>
  );
}
