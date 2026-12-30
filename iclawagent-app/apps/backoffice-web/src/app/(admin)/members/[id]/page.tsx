"use client";

export const runtime = "edge";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import { demoDisabledProps } from "@/lib/demo/disabled";
import { MemberAccountCard } from "./account-card";
import { MemberAuditTab } from "./audit-tab";
import {
  formatDate,
  formatDateTime,
  planLabel,
  statusBadgeVariant,
} from "@/lib/utils";
import type {
  BackofficeMemberDetailResponse,
  MemberPlan,
  MemberStatus,
} from "@iclawagent/shared";

export default function MemberDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { admin, loading: adminLoading } = useAdmin();
  const [data, setData] = useState<BackofficeMemberDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);

  // Editable fields
  const [dailyLimit, setDailyLimit] = useState("");
  const [sidecarDailyLimit, setSidecarDailyLimit] = useState("");
  const [trialExpiresAt, setTrialExpiresAt] = useState("");

  useEffect(() => {
    if (!admin) return;
    api.members
      .get(id)
      .then((res) => {
        setData(res);
        if (res.quota) {
          setDailyLimit(String(res.quota.daily_limit));
          setSidecarDailyLimit(String(res.quota.sidecar_daily_limit));
          setTrialExpiresAt(res.quota.trial_expires_at ?? "");
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [admin, id]);

  async function handleUpdateMember(
    updates: { status?: MemberStatus; plan?: MemberPlan },
  ) {
    setSaving(true);
    try {
      const updated = await api.members.update(id, updates);
      setData((prev) => (prev ? { ...prev, member: updated } : prev));
      setConfirmDisable(false);
    } catch (err) {
      console.error("Update failed:", err);
    } finally {
      setSaving(false);
    }
  }

  async function handleQuotaOverride() {
    setSaving(true);
    try {
      await api.members.updateQuota(id, {
        dailyLimit: dailyLimit ? Number(dailyLimit) : undefined,
        sidecarDailyLimit: sidecarDailyLimit
          ? Number(sidecarDailyLimit)
          : undefined,
        trialExpiresAt: trialExpiresAt || null,
      });
      const refreshed = await api.members.get(id);
      setData(refreshed);
    } catch (err) {
      console.error("Quota override failed:", err);
    } finally {
      setSaving(false);
    }
  }

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-lg font-medium">Member not found</p>
        <Button variant="ghost" className="mt-4" onClick={() => router.back()}>
          Go Back
        </Button>
      </div>
    );
  }

  const { member, config, quota } = data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{member.email}</h1>
          <p className="text-sm text-muted-foreground">
            Member ID: {member.id}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Member Info */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Member Info</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <InfoRow label="Email" value={member.email} />
            <InfoRow label="Display Name" value={member.displayName ?? "—"} />
            {!DEMO_MODE && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Plan</span>
                <Badge variant="outline">{planLabel(member.plan)}</Badge>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Status</span>
              <Badge variant={statusBadgeVariant(member.status)}>
                {member.status}
              </Badge>
            </div>
            <InfoRow
              label="Bot Type"
              value={member.telegramBotType}
            />
            <InfoRow
              label="Telegram User ID"
              value={member.telegramUserId ? String(member.telegramUserId) : "—"}
            />
            <InfoRow label="Joined" value={formatDate(member.createdAt)} />
          </CardContent>
        </Card>

        {/* Config Safe View */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Configuration</CardTitle>
            <CardDescription>Read-only safe view</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {config ? (
              <>
                <InfoRow label="LLM Provider" value={config.llm_provider} />
                <InfoRow label="LLM Model" value={config.llm_model} />
                <InfoRow label="Auth Mode" value={config.llm_auth_mode} />
                <InfoRow
                  label="BYOK Keys"
                  value={
                    config.llm_byok_providers && config.llm_byok_providers.length > 0
                      ? config.llm_byok_providers
                          .filter((p) => p.status === "set")
                          .map((p) => p.provider)
                          .join(", ") || "—"
                      : "—"
                  }
                />
                <InfoRow
                  label="Google OAuth"
                  value={config.google_status}
                />
                <InfoRow label="Timezone" value={config.timezone} />
                <InfoRow label="Language" value={config.preferred_language} />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                No configuration available.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Plan override and account status */}
        <MemberAccountCard
          key={member.id}
          member={member}
          saving={saving}
          confirmDisable={confirmDisable}
          onConfirmDisableChange={setConfirmDisable}
          onUpdate={handleUpdateMember}
        />

        {/* Quota Override */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Quota Override</CardTitle>
            <CardDescription>
              {DEMO_MODE
                ? "Manually adjust daily limits"
                : "Manually adjust daily limits and trial expiration"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {quota && (
              <div className="mb-4 rounded-md border bg-muted/50 p-3 text-sm">
                <p>
                  Current usage: <strong>{quota.daily_used}</strong> /{" "}
                  {quota.daily_limit} daily
                </p>
                <p>
                  Sidecar: <strong>{quota.sidecar_daily_used ?? 0}</strong> /{" "}
                  {quota.sidecar_daily_limit} daily
                </p>
                {!DEMO_MODE && quota.trial_expires_at && (
                  <p>
                    Trial expires:{" "}
                    <strong>{formatDateTime(quota.trial_expires_at)}</strong>
                  </p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label>Daily Limit</Label>
              <Input
                type="number"
                value={dailyLimit}
                onChange={(e) => setDailyLimit(e.target.value)}
                placeholder="e.g. 50"
                {...demoDisabledProps()}
              />
            </div>
            <div className="space-y-2">
              <Label>Sidecar Daily Limit</Label>
              <Input
                type="number"
                value={sidecarDailyLimit}
                onChange={(e) => setSidecarDailyLimit(e.target.value)}
                placeholder="e.g. 100"
                {...demoDisabledProps()}
              />
            </div>
            {!DEMO_MODE && (
              <div className="space-y-2">
                <Label>Trial Expires At</Label>
                <Input
                  type="datetime-local"
                  value={trialExpiresAt ? trialExpiresAt.slice(0, 16) : ""}
                  onChange={(e) =>
                    setTrialExpiresAt(
                      e.target.value ? new Date(e.target.value).toISOString() : "",
                    )
                  }
                />
              </div>
            )}
            <Button
              onClick={handleQuotaOverride}
              disabled={saving}
              className="gap-2"
              {...demoDisabledProps()}
            >
              <Save className="h-4 w-4" />
              Save Quota
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Merged Portal+Backoffice audit timeline (extracted, keeps page <400 lines) */}
      <MemberAuditTab memberId={id} />
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}
