"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  MessageSquare,
  ExternalLink,
  Plus,
  RefreshCw,
  Sparkles,
  ChevronDown,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InstanceCard } from "@/components/instance-card";
import { WaitlistCard } from "@/components/waitlist-card";
import { api } from "@/lib/api";
import type {
  PortalAuthMeResponse,
  PortalInstanceResponse,
  PortalOnboardingStateResponse,
  PortalTelegramStatusResponse,
  PortalRegionOptionsResponse,
  PortalPlacement,
  InfraProvider,
} from "@iclawagent/shared";
import { PROVIDER_OPTIONS } from "@/lib/constants";
import { demoDisabledProps } from "@/lib/demo/config";
import { memberGateMessage, resolveWaitlistGate } from "@/lib/onboarding";


export default function DashboardPage() {
  const [member, setMember] = useState<PortalAuthMeResponse | null>(null);
  const [instances, setInstances] = useState<PortalInstanceResponse[]>([]);
  const [telegram, setTelegram] =
    useState<PortalTelegramStatusResponse | null>(null);
  const [onboarding, setOnboarding] =
    useState<PortalOnboardingStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [memberError, setMemberError] = useState(false);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [isProvisionDialogOpen, setIsProvisionDialogOpen] = useState(false);
  const [infraProvider, setInfraProvider] = useState<InfraProvider>("zeabur");
  const [infraRegion, setInfraRegion] = useState("");
  const [regionOptions, setRegionOptions] = useState<
    PortalRegionOptionsResponse | PortalPlacement[] | null
  >(null);

  async function load() {
    setLoading(true);
    try {
      // Each fetch is guarded independently so a single failing call cannot
      // blank unrelated dashboard sections. See INC-2026-06-23.
      const [m, i, t, o] = await Promise.all([
        api.auth.me().then(
          (res) => {
            setMemberError(false);
            return res;
          },
          () => {
            setMemberError(true);
            return null;
          },
        ),
        api.instances.list().catch(() => [] as PortalInstanceResponse[]),
        api.telegram.status().catch(() => null),
        api.onboarding.state().catch(() => null),
      ]);
      setMember(m);
      setInstances(i);
      setTelegram(t);
      setOnboarding(o);

      api.regions
        .list()
        .then((regions) => {
          setRegionOptions(regions);
          setInfraRegion("");
        })
        .catch(() => {
          api.instances.regions().then((regions) => {
            setRegionOptions(regions);
            const firstZeaburRegion = regions.zeabur?.[0]?.code;
            if (firstZeaburRegion) setInfraRegion(firstZeaburRegion);
          }).catch(() => {});
        });
    } catch {
      // handled by individual catches
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleProvision() {
    if (instances.length > 0) {
      return;
    }
    setActionLoading("provision");
    setProvisionError(null);
    try {
      await api.instances.create({
        provider: infraProvider,
        region: infraRegion.trim() || undefined,
      });
      setIsProvisionDialogOpen(false);
      await load();
    } catch (err) {
      console.error("Provision failed:", err);
      // §5 site 5 (D22): a gate 403 was previously invisible here (only
      // console.error'd) — surface it so a waitlisted member sees why.
      setProvisionError(memberGateMessage(err) ?? "We could not create the workspace. Please try again.");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleInstanceAction(
    id: string,
    action: "stop" | "start" | "destroy",
  ) {
    setActionLoading(`${action}-${id}`);
    setActionError(null);
    try {
      if (action === "stop") await api.instances.stop(id);
      else if (action === "start") await api.instances.start(id);
      else await api.instances.destroy(id);
      await load();
    } catch (err) {
      console.error(`Instance ${action} failed:`, err);
      // `start` resumes billing and is gated by assertMemberActive, so it can
      // now return 403 member_disabled. Without this the button would just do
      // nothing, with the reason visible only in the console.
      setActionError(memberGateMessage(err));
    } finally {
      setActionLoading(null);
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex items-center gap-3 rounded-full border border-border bg-card px-5 py-3 text-sm text-muted-foreground shadow-sm">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Loading dashboard...
        </div>
      </div>
    );
  }

  const hasExistingInstance = instances.length > 0;
  // §5 fail-open predicate: `?? false` (never `?? true`) — hiding the create
  // button from an approved member during a transient /auth/me blip is a
  // worse failure than briefly showing it to an unapproved one, who is
  // stopped by the server 403 anyway (D20 step 3 / E-K).
  const canCreateInstance =
    resolveWaitlistGate({
      enabled: member?.waitlistEnabled ?? false,
      status: member?.waitlistStatus ?? "none",
    }) === "open";
  const hasPhase2Regions = Array.isArray(regionOptions);
  const phase2Regions = hasPhase2Regions ? regionOptions : null;
  const hasPhase2Capacity =
    !phase2Regions || phase2Regions.some((region) => region.available);
  const disableProvisionForCapacity =
    infraProvider === "zeabur" &&
    Boolean(phase2Regions) &&
    (!phase2Regions || phase2Regions.length === 0 || !hasPhase2Capacity);
  const showSetupBanner = Boolean(
    onboarding && onboarding.status !== "completed",
  );
  const displayName = member?.displayName ?? member?.email?.split("@")[0];
  const firstName = displayName?.split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? "Good morning"
      : hour < 18
        ? "Good afternoon"
        : "Good evening";
  const resumeLabel =
    onboarding?.currentStep === "llm"
      ? "Resume AI access"
      : onboarding?.currentStep === "telegram"
        ? "Resume Telegram"
        : onboarding?.currentStep === "workspace"
          ? "Resume workspace"
          : "Resume setup";

  return (
    <div className="space-y-6">
      {memberError && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
          <CardContent className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-amber-900 dark:text-amber-200">
              We couldn&apos;t load your account details. Your session may have
              expired — please refresh or sign in again.
            </p>
            <Button variant="outline" onClick={() => load()}>
              <RefreshCw className="h-4 w-4" />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}
      <div>
        <h1
          className="text-4xl font-normal tracking-[-0.04em] text-foreground md:text-5xl"
          style={{ fontFamily: "var(--font-fraunces)", lineHeight: "1.05" }}
        >
          {greeting}
          {firstName ? (
            <>
              , <em className="text-primary">{firstName}</em>
            </>
          ) : null}
          .
        </h1>
        <p className="mt-2 text-base leading-7 text-muted-foreground">
          Welcome back to your workspace.
        </p>
      </div>

      {showSetupBanner && (
        <Card className="border-cyan-200 bg-cyan-50/50 dark:border-cyan-800 dark:bg-cyan-950/50" style={{ borderRadius: "var(--radius-card, 20px)" }}>
          <CardHeader className="border-b-cyan-100 bg-cyan-50/60 dark:border-b-cyan-900 dark:bg-cyan-950/60">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
                  <Sparkles className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
                </div>
                <div>
                  <CardTitle className="text-xl">
                    Finish guided setup
                  </CardTitle>
                  <CardDescription className="mt-2 max-w-2xl text-sm leading-6">
                    Your dashboard stays available, but the new setup lane is the
                    fastest place to finish AI access, Telegram linking, and
                    workspace readiness in one flow.
                  </CardDescription>
                </div>
              </div>
              <Badge
                variant="outline"
                className="border-cyan-200 bg-white text-cyan-700 dark:border-cyan-800 dark:bg-zinc-900 dark:text-cyan-300"
              >
                {resumeLabel}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
              {onboarding?.resume.afterCleanup
                ? onboarding.resume.message
                : onboarding?.currentStep === "llm"
                  ? "Your onboarding is still waiting on Step 1, so the guided setup lane is the safest place to finish provider setup and workspace ensure together."
                  : "Your dashboard stays available, but setup will resume you at the next incomplete step with live Telegram and workspace status."}
            </p>
            <Button asChild>
              <Link href="/setup">
                Open Setup
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* E-K: never rendered when member === null — a card whose own status
          and CTA could not be read is worse than nothing. */}
      {member && (
        <WaitlistCard
          member={member}
          onApplied={(res) =>
            setMember((m) => (m ? { ...m, waitlistStatus: res.status } : m))
          }
        />
      )}

      {!telegram?.linked && (
        <Card className="border-dashed border-border">
          <CardHeader>
            <div className="flex items-start gap-3">
              <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
                <MessageSquare className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
              </div>
              <div>
                <CardTitle className="text-lg">Get Started</CardTitle>
                <CardDescription>
                  Connect your Telegram account to start chatting with your AI
                  agent.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/telegram">
                Connect Telegram
                <ExternalLink className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div>
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-slate-500 dark:text-zinc-400">
            Instances
          </p>
          {canCreateInstance && (
          <Dialog open={isProvisionDialogOpen} onOpenChange={setIsProvisionDialogOpen}>
              <DialogTrigger asChild>
                <Button
                  size="sm"
                  disabled={actionLoading !== null || hasExistingInstance}
                  title={
                    hasExistingInstance
                      ? "One instance is currently supported"
                      : "Create a new instance"
                  }
                  {...demoDisabledProps()}
                >
                  <Plus className="h-4 w-4" />
                  New Instance
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>Create New Instance</DialogTitle>
                  <DialogDescription>
                    Select the infrastructure provider and region for your new AI workspace.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-6 py-4">
                  <div className="space-y-4">
                    <h4 className="text-sm font-semibold text-foreground">
                      Infrastructure Provider
                    </h4>
                    <div className="grid gap-4 md:grid-cols-2">
                      {PROVIDER_OPTIONS.map((option) => {
                        const selected = infraProvider === option.value;
                        return (
                          <div
                            key={option.value}
                            onClick={() => {
                              setInfraProvider(option.value as InfraProvider);
                              if (Array.isArray(regionOptions)) {
                                setInfraRegion("");
                              } else if (
                                regionOptions &&
                                regionOptions[option.value as InfraProvider]?.length > 0
                              ) {
                                setInfraRegion(
                                  regionOptions[option.value as InfraProvider][0].code,
                                );
                              }
                            }}
                            className={`relative cursor-pointer rounded-2xl border p-4 transition-all ${
                              selected
                                ? "border-cyan-500 bg-card shadow-sm ring-1 ring-cyan-500"
                                : "border-border bg-card/50 hover:border-muted-foreground/40"
                            }`}
                          >
                            {option.recommended && (
                              <span className="absolute -top-2.5 right-4 rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-semibold text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300">
                                Recommended
                              </span>
                            )}
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1">
                                <p
                                  className={`font-semibold ${selected ? "text-cyan-900 dark:text-cyan-100" : "text-foreground"}`}
                                >
                                  {option.title}
                                </p>
                                <p className="text-sm leading-snug text-muted-foreground">
                                  {option.description}
                                </p>
                              </div>
                              <div
                                className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                  selected
                                    ? "border-cyan-500 bg-cyan-500"
                                    : "border-border"
                                }`}
                              >
                                {selected && <CheckCircle2 className="h-3 w-3 text-white" />}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {regionOptions && (
                    <div className="space-y-4">
                      <h4 className="text-sm font-semibold text-foreground">
                        Select Region
                      </h4>
                      <div className="relative">
                        {Array.isArray(regionOptions) ? (
                          regionOptions.length === 0 || !hasPhase2Capacity ? (
                            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              No workspace capacity available right now — please contact support.
                            </div>
                          ) : (
                            <select
                              value={infraRegion}
                              onChange={(e) => setInfraRegion(e.target.value)}
                              className="w-full appearance-none rounded-xl border border-border bg-card px-4 py-3 pr-10 text-sm text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
                            >
                              <option value="">No preference (auto-balance)</option>
                              {regionOptions.map((r) => (
                                <option
                                  key={r.code}
                                  value={r.code}
                                  disabled={!r.available}
                                >
                                  {r.label} ({r.cloud})
                                  {!r.available ? " — Full" : ""}
                                </option>
                              ))}
                            </select>
                          )
                        ) : (
                          <select
                            value={infraRegion}
                            onChange={(e) => setInfraRegion(e.target.value)}
                            className="w-full appearance-none rounded-xl border border-border bg-card px-4 py-3 pr-10 text-sm text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
                          >
                            {regionOptions[infraProvider]?.map((r: any) => (
                              <option key={r.code} value={r.code}>
                                {r.label} ({r.cloud})
                              </option>
                            ))}
                          </select>
                        )}
                        <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                  )}
                </div>

                {provisionError && (
                  <p className="text-sm text-red-600 dark:text-red-400">{provisionError}</p>
                )}

                <DialogFooter>
                  <Button variant="outline" onClick={() => setIsProvisionDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleProvision}
                    disabled={actionLoading !== null || disableProvisionForCapacity}
                  >
                    {actionLoading === "provision" ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                        Provisioning...
                      </>
                    ) : (
                      "Create Instance"
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>

        {instances.length === 0 ? (
          <Card className="border-dashed border-border">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Activity className="mb-4 h-8 w-8 text-muted-foreground" />
              <p className="mb-2 text-sm text-muted-foreground">
                No instances yet
              </p>
              {canCreateInstance && (
                <Button
                  size="sm"
                  onClick={() => setIsProvisionDialogOpen(true)}
                  disabled={actionLoading !== null}
                >
                  Create Your First Instance
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {actionError && (
              <p className="text-sm text-red-600 dark:text-red-400">{actionError}</p>
            )}
            {instances.map((inst) => (
              <InstanceCard
                key={inst.id}
                instance={inst}
                actionLoading={actionLoading}
                onAction={handleInstanceAction}
                onError={(message) => console.error(message)}
              />
            ))}
          </div>
        )}
      </div>

      <Card style={{ borderRadius: "var(--radius-card, 20px)" }}>
        <CardContent className="flex flex-col gap-4 py-5 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="text-base">Explore Skills</CardTitle>
            <CardDescription className="mt-1">
              Give your agent superpowers with pre-built skill packs.
            </CardDescription>
          </div>
          <Button variant="outline" className="rounded-xl" asChild>
            <Link href="/skills">
              Browse skills
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
