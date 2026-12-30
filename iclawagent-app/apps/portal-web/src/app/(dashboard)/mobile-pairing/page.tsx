"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Copy, Check, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { api, ApiError } from "@/lib/api";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { pairingPollDecision, regenerateCooldownMsRemaining } from "@/lib/mobile-pairing";
import { PAIRING_LIMITS } from "@iclawagent/shared";
import type {
  PairingDevice,
  PortalInstanceResponse,
  PortalPairingCreateResponse,
  PortalPairingStatus,
} from "@iclawagent/shared";

// Poll cadence must be >= the sidecar's own gateway-CLI exec latency
// (CMD_TIMEOUT_MS=35_000) so the 10-min window issues sequential polls
// instead of a backlog of overlapping ~30s Zeabur execs.
const POLL_INTERVAL_MS = 32_000;

type PairingErrorState = string | null;

function errorCopy(code: string): string {
  switch (code) {
    case "instance_not_running":
      return "Start your instance before pairing a mobile device.";
    case "public_endpoint_missing":
      return "This instance can't be paired.";
    case "setup_code_unsupported":
      return "This instance's image is too old for mobile pairing.";
    case "rate_limited":
      return "Please wait a moment before generating a new code.";
    default:
      return "Something went wrong. Please try again.";
  }
}

function toPairingErrorCode(error: unknown): PairingErrorState {
  // Keep the raw code — errorCopy's default branch covers unknown codes, so
  // no failure is ever silently swallowed.
  if (error instanceof ApiError) return error.code;
  return "pairing_failed";
}

function statusBadge(status: PortalPairingStatus): { variant: "success" | "secondary" | "outline"; label: string } {
  if (status === "connected") return { variant: "success", label: "Connected" };
  if (status === "expired") return { variant: "secondary", label: "Expired" };
  return { variant: "outline", label: "Waiting for scan" };
}

export default function MobilePairingPage() {
  const [loading, setLoading] = useState(true);
  const [instances, setInstances] = useState<PortalInstanceResponse[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PortalPairingCreateResponse | null>(null);
  const [status, setStatus] = useState<PortalPairingStatus>(DEMO_MODE ? "connected" : "waiting");
  const [generating, setGenerating] = useState(false);
  const [errorCode, setErrorCode] = useState<PairingErrorState>(null);
  const [copied, setCopied] = useState(false);
  const [devices, setDevices] = useState<PairingDevice[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [lastGenerateAt, setLastGenerateAt] = useState<number | null>(null);
  const [cooldownMsLeft, setCooldownMsLeft] = useState(0);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  // Poll-loop generation counter: bumped whenever a pairing's loop starts or
  // is torn down, so an in-flight poll for a superseded pairing can neither
  // apply stale state nor re-schedule itself over the new loop.
  const pollEpochRef = useRef(0);
  const statusRef = useRef<PortalPairingStatus>("waiting");
  // Devices-request generation counter: bumped on every loadDevices() call,
  // so a slower in-flight request for a since-superseded instance can't
  // overwrite the current instance's device list when it finally resolves.
  const devicesReqRef = useRef(0);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const runningInstances = instances.filter((i) => i.status === "running");

  useEffect(() => {
    (async () => {
      try {
        const list = await api.instances.list();
        setInstances(list);
        const running = list.filter((i) => i.status === "running");
        if (running.length > 0) setSelectedId(running[0].id);
      } catch {
        // handled by the empty-state views below
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const scheduleNextPoll = useCallback(
    (tick: () => void) => {
      stopPolling();
      pollTimerRef.current = window.setTimeout(tick, POLL_INTERVAL_MS);
    },
    [stopPolling],
  );

  const pollOnce = useCallback(
    async (current: PortalPairingCreateResponse, epoch: number) => {
      if (epoch !== pollEpochRef.current) return; // a newer pairing owns the loop
      if (pollInFlightRef.current) {
        // A superseded pairing's request is still in flight — retry next
        // interval instead of silently dropping this loop's only pending tick.
        scheduleNextPoll(() => void pollOnce(current, epoch));
        return;
      }

      const preCheck = pairingPollDecision({
        status: statusRef.current,
        now: Date.now(),
        expiresAt: current.expiresAt,
      });
      if (preCheck.next === "stop") {
        setStatus(preCheck.display);
        stopPolling();
        return;
      }

      pollInFlightRef.current = true;
      try {
        const result = await api.mobilePairing.status({
          instanceId: current.instanceId,
          expiresAt: current.expiresAt,
          baselineNodeIds: current.baselineNodeIds,
        });
        if (epoch !== pollEpochRef.current) return; // stale by the time it resolved
        const decision = pairingPollDecision({
          status: result.status,
          now: Date.now(),
          expiresAt: current.expiresAt,
        });
        setStatus(decision.display);
        if (decision.next === "stop") {
          stopPolling();
          return;
        }
      } catch {
        // transient — keep polling until expiry
      } finally {
        pollInFlightRef.current = false;
      }

      if (epoch !== pollEpochRef.current) return;
      scheduleNextPoll(() => void pollOnce(current, epoch));
    },
    [scheduleNextPoll, stopPolling],
  );

  useEffect(() => {
    if (!pairing) return;
    const epoch = ++pollEpochRef.current;
    statusRef.current = "waiting";
    setStatus("waiting");
    scheduleNextPoll(() => void pollOnce(pairing, epoch));
    return () => {
      pollEpochRef.current++;
      stopPolling();
    };
  }, [pairing, pollOnce, scheduleNextPoll, stopPolling]);

  useEffect(() => {
    if (lastGenerateAt === null) return;
    const update = () => {
      const left = regenerateCooldownMsRemaining(
        lastGenerateAt,
        Date.now(),
        PAIRING_LIMITS.generateDebounceMs,
      );
      setCooldownMsLeft(left);
      if (left <= 0) window.clearInterval(timer);
    };
    const timer = window.setInterval(update, 1_000);
    update();
    return () => window.clearInterval(timer);
  }, [lastGenerateAt]);

  const loadDevices = useCallback(async () => {
    if (!selectedId) return;
    const requestId = ++devicesReqRef.current;
    try {
      const result = await api.mobilePairing.devices(selectedId);
      if (requestId !== devicesReqRef.current) return; // superseded by a newer instance selection
      setDevices(result.devices);
    } catch {
      // best-effort — device list stays as-is
    }
  }, [selectedId]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (status === "connected") void loadDevices();
  }, [status, loadDevices]);

  const handleGenerate = useCallback(async () => {
    if (!selectedId) return;
    setGenerating(true);
    setErrorCode(null);
    try {
      const result = await api.mobilePairing.setupCode(selectedId);
      setLastGenerateAt(Date.now());
      setPairing(result);
    } catch (error) {
      // Keep the previous pairing and its poll loop — the old code is still
      // valid, so a failed regenerate must not destroy it.
      setErrorCode(toPairingErrorCode(error));
    } finally {
      setGenerating(false);
    }
  }, [selectedId]);

  const handleCopy = useCallback(async () => {
    if (!pairing) return;
    await navigator.clipboard.writeText(pairing.setupCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [pairing]);

  const handleRevoke = useCallback(
    async (deviceId: string) => {
      if (!selectedId) return;
      setRevokingId(deviceId);
      try {
        await api.mobilePairing.revoke(selectedId, deviceId);
        await loadDevices();
      } catch {
        // the device staying in the list is the implicit failure signal
      } finally {
        setRevokingId(null);
      }
    },
    [selectedId, loadDevices],
  );

  const selectInstance = useCallback(
    (id: string) => {
      setSelectedId(id);
      setPairing(null);
      setErrorCode(null);
      // Reset status too — leaving it "connected" would keep showing the
      // previous instance's connected state and re-fire the devices reload.
      setStatus("waiting");
      // Clear the device list immediately — otherwise the previous instance's
      // devices stay rendered under the newly selected instance until (and
      // unless) the new instance's own fetch resolves.
      setDevices([]);
      // The server debounce is keyed per instance, so the cooldown resets.
      setLastGenerateAt(null);
      setCooldownMsLeft(0);
      stopPolling();
      // Synchronously invalidate any in-flight status poll for the previous
      // instance. stopPolling() only cancels the scheduled timer — it can't
      // cancel a request that's already awaiting a response — and the
      // pairing effect's own epoch bump (its cleanup) doesn't run until
      // after this click's re-render, leaving a window where a stale
      // "connected" result could land on the newly selected instance.
      pollEpochRef.current++;
    },
    [stopPolling],
  );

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

  if (instances.length === 0 || runningInstances.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Mobile App"
          description="Bind the OpenClaw mobile App to your instance."
        />
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">
            {instances.length === 0
              ? "You do not have an instance yet. Create one from Setup before pairing a mobile device."
              : "Start your instance before pairing a mobile device."}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Mobile App" description="Scan a QR code to bind the OpenClaw mobile App to your instance." />

      {runningInstances.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Instance</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {runningInstances.map((instance) => (
              <Button
                key={instance.id}
                variant={selectedId === instance.id ? "default" : "outline"}
                size="sm"
                onClick={() => selectInstance(instance.id)}
              >
                {instance.region}
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Pair
              </p>
              <CardTitle className="mt-2 flex items-center gap-2 text-3xl">
                <Smartphone className="h-7 w-7" />
                Connect the mobile App
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Open the OpenClaw App and scan this code, or paste the setup code manually.
                The code expires 10 minutes after it is generated.
              </CardDescription>
            </div>
            {pairing && (
              <Badge variant={statusBadge(status).variant}>{statusBadge(status).label}</Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {errorCode && (
            <div className="flex items-start gap-3 rounded-3xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800 shadow-sm dark:border-red-800 dark:bg-red-950 dark:text-red-300">
              <p>{errorCopy(errorCode)}</p>
            </div>
          )}

          {(!pairing || status === "expired") && (
            <Button onClick={handleGenerate} disabled={generating} {...demoDisabledProps()}>
              {generating ? "Generating..." : pairing ? "Generate a new code" : "Generate QR code"}
            </Button>
          )}

          {pairing && status !== "connected" && status !== "expired" && (
            <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70">
              <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                <div className="rounded-2xl bg-white p-3">
                  <QRCodeSVG value={pairing.setupCode} size={176} />
                </div>
                <div className="flex-1 space-y-3">
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded-xl border border-cyan-200 bg-white px-3 py-2 font-mono text-xs dark:border-cyan-800 dark:bg-zinc-900">
                      {pairing.setupCode}
                    </code>
                    <Button variant="outline" size="icon" className="h-9 w-9" onClick={handleCopy}>
                      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Expires: {new Date(pairing.expiresAt).toLocaleTimeString()}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="outline"
                      onClick={handleGenerate}
                      disabled={generating || cooldownMsLeft > 0}
                    >
                      {cooldownMsLeft > 0
                        ? `Regenerate (${Math.ceil(cooldownMsLeft / 1000)}s)`
                        : "Regenerate"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {status === "connected" && (
            <p className="text-sm text-emerald-700 dark:text-emerald-400">
              Your mobile App is connected.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Connected devices</CardTitle>
          <CardDescription>Mobile Apps currently paired with this instance.</CardDescription>
        </CardHeader>
        <CardContent>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No devices connected yet.</p>
          ) : (
            <ul className="space-y-2">
              {devices.map((device) => (
                <li
                  key={device.id}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <span className="font-mono text-xs text-muted-foreground">
                    {device.label ?? device.id}
                  </span>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => handleRevoke(device.id)}
                    disabled={revokingId === device.id}
                    {...demoDisabledProps()}
                  >
                    <Trash2 className="h-4 w-4" />
                    {revokingId === device.id ? "Revoking..." : "Revoke"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
