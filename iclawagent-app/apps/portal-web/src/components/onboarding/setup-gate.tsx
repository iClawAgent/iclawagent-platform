"use client";

import { useEffect, useState } from "react";
import type { PortalAuthMeResponse } from "@iclawagent/shared";
import { api } from "@/lib/api";
import { resolveWaitlistGate } from "@/lib/onboarding";
import { SetupExperience } from "@/components/onboarding/setup-experience";
import { SetupLoading } from "@/components/onboarding/setup-loading";
import { WaitlistGate } from "@/components/onboarding/waitlist-gate";

/**
 * D20 — owns the single `GET /auth/me` on `/setup`. `useOnboarding()` is
 * called unconditionally inside `<SetupExperience />` and contains an
 * auto-provision effect that re-arms on failure, so the waitlist branch MUST
 * live above it — React cannot conditionally skip a hook. This is the
 * highest-severity design constraint in the plan (§5).
 */
export function SetupGate() {
  const [member, setMember] = useState<PortalAuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failedOpen, setFailedOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const res = await api.auth.me();
        if (mounted) setMember(res);
      } catch {
        // D20 step 3 / Architecture Invariants: fail OPEN to <SetupExperience />.
        // UI hiding is UX; the server 403 on POST /instances is the real gate.
        // Never render the waitlist gate on a network error — that would
        // lock an approved member out of their own wizard.
        if (mounted) setFailedOpen(true);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (loading) return <SetupLoading />;
  if (failedOpen || !member) return <SetupExperience />;

  const gate = resolveWaitlistGate({ enabled: member.waitlistEnabled, status: member.waitlistStatus });
  if (gate === "open") {
    // skipMemberBootstrap (D20): this component already awaited /auth/me —
    // useOnboarding() must not repeat it, or /setup issues two GET /auth/me
    // per load on the one authenticated route mounted without rateLimiter.
    return <SetupExperience skipMemberBootstrap />;
  }

  return (
    <WaitlistGate
      status={member.waitlistStatus}
      onApplied={(res) => {
        // D24: local state reconciliation, NOT a re-fetch — the response
        // body already is the stored row, and /setup has no rateLimiter.
        setMember((current) => (current ? { ...current, waitlistStatus: res.status } : current));
      }}
    />
  );
}
