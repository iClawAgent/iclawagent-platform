"use client";

import { useEffect, useState } from "react";
import {
  CreditCard,
  RefreshCw,
  Check,
  ArrowUp,
  AlertTriangle,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/api";
import { cn, planLabel } from "@/lib/utils";
import type {
  PortalSubscriptionResponse,
  PortalAuthMeResponse,
} from "@iclawagent/shared";

const PLANS = [
  {
    plan: "plus" as const,
    name: "Plus",
    price: "$9/month",
    features: [
      "Unlimited messages",
      "All LLM providers",
      "Bring Your Own Bot",
      "Custom API key",
    ],
  },
  {
    plan: "pro" as const,
    name: "Pro",
    price: "$29/month",
    features: [
      "Everything in Plus",
      "Advanced models",
      "Extended context",
      "API access",
      "Dedicated support",
    ],
  },
];

export default function SubscriptionPage() {
  const [member, setMember] = useState<PortalAuthMeResponse | null>(null);
  const [sub, setSub] = useState<PortalSubscriptionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    Promise.all([api.auth.me(), api.subscription.get()])
      .then(([m, s]) => {
        setMember(m);
        setSub(s);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function handleCheckout(plan: "plus" | "pro") {
    setActionLoading(`checkout-${plan}`);
    setMessage(null);
    try {
      const result = await api.checkout.create({ plan });
      if (result.checkoutUrl) {
        window.location.href = result.checkoutUrl;
      }
    } catch {
      setMessage({ type: "error", text: "Failed to start checkout." });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleCancel() {
    setActionLoading("cancel");
    setMessage(null);
    try {
      await api.subscription.cancel();
      setMessage({
        type: "success",
        text: "Subscription cancelled. You will be downgraded at the end of your billing period.",
      });
      setCancelOpen(false);
      const s = await api.subscription.get();
      setSub(s);
    } catch {
      setMessage({ type: "error", text: "Failed to cancel subscription." });
    } finally {
      setActionLoading(null);
    }
  }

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

  const currentPlan = member?.plan ?? "free_trial";
  const isFreePlan = currentPlan === "free_trial";
  const hasPaidSub = sub?.status === "active";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription"
        description="Manage your subscription and billing."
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
          <p>{message.text}</p>
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
                <CreditCard className="h-5 w-5 text-muted-foreground" />
              </div>
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Billing
                </p>
                <CardTitle className="mt-2 text-3xl">
                  Current Plan
                </CardTitle>
              </div>
            </div>
            <Badge
              variant={hasPaidSub ? "success" : isFreePlan ? "warning" : "secondary"}
            >
              {hasPaidSub
                ? "Active"
                : isFreePlan
                  ? "Free Trial"
                  : sub?.status ?? "None"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-2xl font-bold text-slate-950 dark:text-zinc-50">
                {planLabel(currentPlan)}
              </span>
              {hasPaidSub && sub?.provider && (
                <span className="text-sm text-muted-foreground">
                  via {sub.provider === "paddle" ? "Paddle" : "NewebPay"}
                </span>
              )}
            </div>
            {sub?.currentPeriodEnd && (
              <p className="mt-2 text-sm text-muted-foreground">
                Current period ends:{" "}
                {new Date(sub.currentPeriodEnd).toLocaleDateString()}
              </p>
            )}
            {hasPaidSub && (
              <div className="mt-4">
                <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm">
                      Cancel Subscription
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        <AlertTriangle className="h-5 w-5 text-destructive" />
                        Cancel Subscription
                      </DialogTitle>
                      <DialogDescription>
                        Are you sure you want to cancel your {planLabel(currentPlan)}{" "}
                        subscription? You will be downgraded to the Free plan at the
                        end of your current billing period.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button
                        variant="outline"
                        onClick={() => setCancelOpen(false)}
                      >
                        Keep Subscription
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={handleCancel}
                        disabled={actionLoading === "cancel"}
                      >
                        {actionLoading === "cancel"
                          ? "Cancelling..."
                          : "Confirm Cancel"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div>
        <p className="mb-4 text-xs font-semibold uppercase tracking-[0.26em] text-muted-foreground">
          {isFreePlan ? "Upgrade Your Plan" : "Change Plan"}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {PLANS.map((p) => {
            const isCurrent = currentPlan === p.plan;
            return (
              <Card
                key={p.plan}
                className={cn(
                  isCurrent && "border-cyan-300 dark:border-cyan-700",
                )}
              >
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div className="flex items-start gap-3">
                      <div className="rounded-2xl bg-white p-3 shadow-sm dark:bg-zinc-900">
                        <Sparkles className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
                      </div>
                      <div>
                        <CardTitle className="text-2xl">{p.name}</CardTitle>
                        <p className="mt-1 text-xl font-bold text-slate-950 dark:text-zinc-50">
                          {p.price}
                        </p>
                      </div>
                    </div>
                    {isCurrent && (
                      <Badge className="border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                        Current Plan
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="rounded-[28px] border border-slate-200 bg-slate-50 p-5 dark:border-zinc-700 dark:bg-zinc-800">
                    <ul className="space-y-3">
                      {p.features.map((f) => (
                        <li
                          key={f}
                          className="flex items-center gap-3 text-sm text-slate-700 dark:text-zinc-300"
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-50 dark:bg-cyan-950">
                            <Check className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                          </span>
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="mt-6">
                    {isCurrent ? (
                      <Button variant="outline" className="w-full" disabled>
                        Current Plan
                      </Button>
                    ) : (
                      <Button
                        className="w-full"
                        onClick={() => handleCheckout(p.plan)}
                        disabled={actionLoading !== null}
                      >
                        <ArrowUp className="h-4 w-4" />
                        {actionLoading === `checkout-${p.plan}`
                          ? "Loading..."
                          : `Upgrade to ${p.name}`}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
