"use client";

import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import type { PortalWaitlistApplyResponse, PortalWaitlistStatus } from "@iclawagent/shared";
import { api } from "@/lib/api";
import { isWaitlistApplyErrorTerminal, waitlistApplyMessage } from "@/lib/onboarding";
import { Button } from "@/components/ui/button";

type ButtonState = "idle" | "submitting" | "applied" | "error";

export interface JoinWaitlistButtonProps {
  status: PortalWaitlistStatus;
  onApplied: (next: PortalWaitlistApplyResponse) => void;
}

/**
 * D24 — the single shared `POST /waitlist` state machine, mounted verbatim
 * by both `<WaitlistGate />` (/setup) and `<WaitlistCard />` (/dashboard) so
 * the apply flow exists once. `status === "pending"` renders `applied`
 * directly on first paint — what makes "重整後狀態不變" (§10 step-6 item 3)
 * true without any client persistence.
 */
export function JoinWaitlistButton({ status, onApplied }: JoinWaitlistButtonProps) {
  const [state, setState] = useState<ButtonState>(status === "pending" ? "applied" : "idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [terminal, setTerminal] = useState(false);

  const handleClick = async () => {
    // Guard re-entry: the server is idempotent (D7), but a second response
    // racing the first into onApplied is still avoidable client-side.
    if (state !== "idle" && state !== "error") return;

    setState("submitting");
    setErrorText(null);

    try {
      const res = await api.waitlist.apply();
      onApplied(res);
      setState("applied");
    } catch (error) {
      setErrorText(waitlistApplyMessage(error));
      setTerminal(isWaitlistApplyErrorTerminal(error));
      setState("error");
    }
  };

  if (state === "applied") {
    return (
      <Button disabled className="gap-2">
        <CheckCircle2 className="h-4 w-4" />
        Access requested — waiting for approval
      </Button>
    );
  }

  return (
    <div className="space-y-2">
      <Button onClick={handleClick} disabled={state === "submitting"} className="gap-2">
        {state === "submitting" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Requesting…
          </>
        ) : (
          "Request access"
        )}
      </Button>
      {state === "error" && errorText && (
        <p className="text-sm text-red-600 dark:text-red-400">
          {errorText}
          {terminal && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="underline underline-offset-2"
              >
                Refresh
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}
