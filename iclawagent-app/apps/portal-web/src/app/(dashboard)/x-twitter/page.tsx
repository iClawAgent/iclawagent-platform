"use client";

import { FormEvent, useState } from "react";
import { AtSign, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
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
import { api, ApiError } from "@/lib/api";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { cn } from "@/lib/utils";

type SetupMessage = {
  type: "success" | "error";
  text: string;
};

// This page has no status endpoint, so the connected state is set here.
const INITIAL_MESSAGE: SetupMessage | null = DEMO_MODE
  ? { type: "success", text: "X/Twitter setup complete: connected as @example_user" }
  : null;

function getSetupErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "no_running_instance") {
      return "Start your AI instance before setting up X/Twitter.";
    }
    if (err.code === "authToken is required" || err.code === "ct0 is required") {
      return "auth_token and ct0 are both required.";
    }
    if (err.code === "bird_setup_failed") {
      return "X/Twitter setup failed. Check the cookie values and try again.";
    }
    return err.message || "X/Twitter setup failed.";
  }

  return "X/Twitter setup failed.";
}

export default function XTwitterPage() {
  const [authToken, setAuthToken] = useState("");
  const [ct0, setCt0] = useState("");
  const [settingUp, setSettingUp] = useState(false);
  const [message, setMessage] = useState<SetupMessage | null>(INITIAL_MESSAGE);

  const canSubmit = authToken.trim().length > 0 && ct0.trim().length > 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);

    if (!canSubmit) {
      setMessage({
        type: "error",
        text: "auth_token and ct0 are both required.",
      });
      return;
    }

    setSettingUp(true);
    try {
      const result = await api.skills.setupBird({
        authToken: authToken.trim(),
        ct0: ct0.trim(),
      });

      if (!result.ok) {
        setMessage({
          type: "error",
          text: `X/Twitter setup could not be verified: ${result.verification.message}`,
        });
        return;
      }

      setMessage({
        type: "success",
        text: `X/Twitter setup complete: ${result.verification.message}`,
      });
      setAuthToken("");
      setCt0("");
    } catch (err) {
      setMessage({ type: "error", text: getSetupErrorMessage(err) });
    } finally {
      setSettingUp(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="X/Twitter"
        description="Connect the Bird skill to your X/Twitter account with browser session cookies."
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
          {message.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <p>{message.text}</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)]">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Setup
                </p>
                <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                  <AtSign className="h-7 w-7" />
                  Browser Cookies
                </CardTitle>
                <CardDescription className="mt-2 max-w-2xl">
                  Use the session cookies from your own signed-in X/Twitter
                  account. Official X API bearer tokens and access tokens are
                  not accepted for this integration.
                </CardDescription>
              </div>
              <Badge variant="warning">Cookie mode</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <form className="space-y-5" onSubmit={handleSubmit}>
              <div className="space-y-2">
                <Label htmlFor="auth-token">auth_token</Label>
                <Input
                  id="auth-token"
                  type="password"
                  autoComplete="off"
                  required
                  placeholder="Paste auth_token cookie value"
                  value={authToken}
                  onChange={(event) => setAuthToken(event.target.value)}
                  className="border-slate-200 bg-white font-mono text-[13px] dark:border-zinc-700 dark:bg-zinc-900"
                  {...demoDisabledProps()}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="ct0">ct0</Label>
                <Input
                  id="ct0"
                  type="password"
                  autoComplete="off"
                  required
                  placeholder="Paste ct0 cookie value"
                  value={ct0}
                  onChange={(event) => setCt0(event.target.value)}
                  className="border-slate-200 bg-white font-mono text-[13px] dark:border-zinc-700 dark:bg-zinc-900"
                  {...demoDisabledProps()}
                />
              </div>

              <Button type="submit" disabled={!canSubmit || settingUp} {...demoDisabledProps()}>
                {settingUp && <Loader2 className="h-4 w-4 animate-spin" />}
                {settingUp ? "Setting up..." : "Set Up X/Twitter"}
              </Button>
              {!canSubmit && !DEMO_MODE && (
                <p className="text-sm text-muted-foreground">
                  auth_token and ct0 are both required.
                </p>
              )}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Find Cookie Values</CardTitle>
            <CardDescription>
              These values grant account access to the runtime skill. Use only
              an account you own.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <ol className="space-y-3 text-sm leading-6 text-muted-foreground">
              <li>1. Sign in to X/Twitter in this browser.</li>
              <li>2. Open browser Developer Tools.</li>
              <li>
                3. Go to Application/Storage -&gt; Cookies -&gt;{" "}
                <span className="font-mono text-xs">https://x.com</span> or{" "}
                <span className="font-mono text-xs">https://twitter.com</span>.
              </li>
              <li>4. Copy the values for auth_token and ct0.</li>
              <li>5. Paste both values into the setup form.</li>
            </ol>

            <div className="rounded-3xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              These are session cookies. Changing your password, logging out,
              or account security events may invalidate them.
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
