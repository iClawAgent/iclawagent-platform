"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import {
  Save,
  RefreshCw,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Link2Off,
  CheckCircle2,
  CircleDashed,
} from "lucide-react";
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
import { api } from "@/lib/api";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { cn } from "@/lib/utils";
import type { PortalMemberConfigResponse, LlmByokProviderStatus } from "@iclawagent/shared";
import { LLM_PROVIDERS } from "@iclawagent/shared";

const AUTH_MODES = [
  {
    value: "api_key",
    label: "API Key (BYOK)",
    description: "Provide your own API key",
  },
  {
    value: "codex_oauth",
    label: "Codex OAuth",
    description: "Authorize with your OpenAI account on the instance",
  },
].filter((mode) => !(DEMO_MODE && mode.value === "codex_oauth"));

const BYOK_PROVIDERS = Object.values(LLM_PROVIDERS).filter((p) => p.byokSupported);

const TIMEZONES = [
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Shanghai",
  "Asia/Singapore",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "UTC",
];

const LANGUAGES = [
  { value: "zh-TW", label: "繁體中文" },
  { value: "zh-CN", label: "简体中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
];

import type { DeviceCodeStartResponse } from "@iclawagent/shared";

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <div className="flex items-center gap-3 rounded-full border border-border bg-card px-5 py-3 text-sm text-muted-foreground shadow-sm">
            <RefreshCw className="h-4 w-4 animate-spin" />
            Loading settings...
          </div>
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}

function SettingsContent() {
  const [config, setConfig] = useState<PortalMemberConfigResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);

  const [authMode, setAuthMode] = useState("api_key");
  const [timezone, setTimezone] = useState("Asia/Taipei");
  const [language, setLanguage] = useState("zh-TW");
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Per-provider key editing state
  const [editingProvider, setEditingProvider] = useState<string | null>(null);
  const [providerApiKey, setProviderApiKey] = useState("");
  const [showProviderKey, setShowProviderKey] = useState(false);

  const [deviceCodeData, setDeviceCodeData] =
    useState<DeviceCodeStartResponse | null>(null);
  const [deviceCodeCountdown, setDeviceCodeCountdown] = useState(0);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    api.members
      .config()
      .then((c) => {
        setConfig(c);
        setAuthMode(c.llmAuthMode === "codex_oauth" ? "codex_oauth" : "api_key");
        setTimezone(c.timezone);
        setLanguage(c.preferredLanguage);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, []);

  async function handleSave() {
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.members.updateConfig({
        llmAuthMode: authMode,
        timezone,
        preferredLanguage: language,
      });
      setConfig(updated);
      setMessage({ type: "success", text: "Settings saved successfully." });
    } catch {
      setMessage({ type: "error", text: "Failed to save settings." });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveProviderKey(provider: string) {
    if (!providerApiKey.trim()) return;
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.members.upsertLlmCredential({
        provider,
        apiKey: providerApiKey.trim(),
      });
      setConfig(updated);
      setProviderApiKey("");
      setEditingProvider(null);
      setMessage({ type: "success", text: `API key saved for ${LLM_PROVIDERS[provider]?.label ?? provider}.` });
    } catch {
      setMessage({ type: "error", text: "Failed to save API key." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteProviderKey(provider: string) {
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.members.deleteLlmCredential(provider);
      setConfig(updated);
      setMessage({ type: "success", text: `API key removed for ${LLM_PROVIDERS[provider]?.label ?? provider}.` });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "cannot_delete_active_provider_key") {
        setMessage({ type: "error", text: "Switch to another provider before removing this key." });
      } else {
        setMessage({ type: "error", text: "Failed to remove API key." });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSetActiveProvider(provider: string) {
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.members.setActiveProvider(provider);
      setConfig(updated);
      setMessage({ type: "success", text: `Active provider switched to ${LLM_PROVIDERS[provider]?.label ?? provider}.` });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "missing_byok_for_provider") {
        setMessage({ type: "error", text: "Add an API key for this provider before activating it." });
      } else {
        setMessage({ type: "error", text: "Failed to switch provider." });
      }
    } finally {
      setSaving(false);
    }
  }

  function stopDeviceCodePolling() {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }

  async function handleConnectOpenAI() {
    setMessage(null);
    setSaving(true);
    try {
      const data = await api.codexOAuth.deviceStart();
      setDeviceCodeData(data);
      setDeviceCodeCountdown(data.expiresIn);

      countdownTimerRef.current = setInterval(() => {
        setDeviceCodeCountdown((prev) => {
          if (prev <= 1) {
            stopDeviceCodePolling();
            setDeviceCodeData(null);
            setMessage({ type: "error", text: "Verification code expired. Please try again." });
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      pollTimerRef.current = setInterval(async () => {
        try {
          const result = await api.codexOAuth.devicePoll();
          console.log("[device-code] poll result:", result);
          if (result.status === "completed") {
            stopDeviceCodePolling();
            setDeviceCodeData(null);
            // Refresh config from the server — do not force a local
            // "connected" state. codexOAuthStatus may be "pending" when
            // token exchange succeeded but runtime activation has not
            // been confirmed by the sidecar yet.
            try {
              const fresh = await api.members.config();
              setConfig(fresh);
              if (fresh.codexOAuthStatus === "connected") {
                setMessage({
                  type: "success",
                  text: "OpenAI account connected successfully.",
                });
              } else {
                setMessage({
                  type: "success",
                  text: "Verification saved. Your workspace is still syncing — it will finish connecting shortly.",
                });
              }
            } catch {
              setMessage({
                type: "success",
                text: "Verification saved. Your workspace is still syncing — it will finish connecting shortly.",
              });
            }
          } else if (result.status === "expired") {
            stopDeviceCodePolling();
            setDeviceCodeData(null);
            setMessage({ type: "error", text: "Verification code expired. Please try again." });
          } else if (result.status === "error") {
            stopDeviceCodePolling();
            setDeviceCodeData(null);
            const errorMessages: Record<string, string> = {
              no_running_instance: "Please start your instance before connecting OpenAI.",
              cloudflare_blocked: "OpenAI server blocked the request. Please try again later.",
              cloudflare_blocked_token: "OpenAI token exchange was blocked. Please try again later.",
            };
            setMessage({
              type: "error",
              text: errorMessages[result.error ?? ""] ?? `Connection failed: ${result.error}`,
            });
          }
        } catch (err) {
          console.warn("[device-code] poll request failed (retrying):", err);
        }
      }, (data.interval ?? 5) * 1000);
    } catch {
      setMessage({ type: "error", text: "Failed to start OpenAI connection." });
    } finally {
      setSaving(false);
    }
  }

  function handleCancelDeviceCode() {
    stopDeviceCodePolling();
    setDeviceCodeData(null);
    setMessage(null);
  }

  async function handleDisconnectOpenAI() {
    setSaving(true);
    try {
      await api.codexOAuth.disconnect();
      setConfig((prev) =>
        prev ? { ...prev, codexOAuthStatus: "disconnected" } : prev,
      );
      setAuthMode("api_key");
      setMessage({ type: "success", text: "OpenAI OAuth disconnected." });
    } catch {
      setMessage({
        type: "error",
        text: "Failed to disconnect OpenAI OAuth.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex items-center gap-3 rounded-full border border-border bg-card px-5 py-3 text-sm text-muted-foreground shadow-sm">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Loading settings...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure your AI agent preferences."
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
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.26em] text-muted-foreground">
                Security
              </p>
              <CardTitle className="mt-2 text-3xl">
                Authentication Mode
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Choose how to authenticate with the LLM provider.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 xl:grid-cols-3">
            {AUTH_MODES.map((mode) => {
              const selected = authMode === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  onClick={() => setAuthMode(mode.value)}
                  className={cn(
                    "rounded-[28px] border p-5 text-left transition-all",
                    selected
                      ? "border-cyan-300 bg-cyan-50 shadow-[0_18px_40px_rgba(8,145,178,0.12)] dark:border-cyan-700 dark:bg-cyan-950"
                      : "border-slate-200 bg-white hover:border-cyan-200 hover:bg-cyan-50/50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:border-cyan-800 dark:hover:bg-cyan-950/50",
                  )}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-lg font-semibold text-foreground">{mode.label}</div>
                    <span
                      className={cn(
                        "flex h-6 w-6 items-center justify-center rounded-full border",
                        selected
                          ? "border-cyan-300 bg-white text-cyan-700 dark:border-cyan-700 dark:bg-zinc-900"
                          : "border-slate-200 text-slate-400 dark:border-zinc-600 dark:text-zinc-500",
                      )}
                    >
                      <span
                        className={cn(
                          "h-2.5 w-2.5 rounded-full transition-colors",
                          selected ? "bg-cyan-600 dark:bg-cyan-400" : "bg-transparent",
                        )}
                      />
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-6 text-muted-foreground">
                    {mode.description}
                  </p>
                </button>
              );
            })}
          </div>

          {authMode === "api_key" && (
            <p className="text-sm text-muted-foreground">
              Configure your API keys per provider in the <strong>LLM Provider Keys</strong> section below.
            </p>
          )}

          {authMode === "codex_oauth" && (
            <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-cyan-800 dark:text-cyan-300">
                  {config?.codexOAuthStatus === "connected" ? (
                    <Link2 className="h-4 w-4" />
                  ) : (
                    <Link2Off className="h-4 w-4" />
                  )}
                  <span className="text-sm font-semibold">OpenAI OAuth Status</span>
                </div>
                <Badge
                  variant={
                    config?.codexOAuthStatus === "connected"
                      ? "success"
                      : "secondary"
                  }
                >
                  {config?.codexOAuthStatus === "connected"
                    ? "Connected"
                    : "Not Connected"}
                </Badge>
              </div>

              {deviceCodeData ? (
                <div className="mt-4 space-y-4">
                  <p className="text-sm leading-6 text-foreground">
                    Open the verification page and enter this code to connect
                    your OpenAI account:
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <code className="rounded-2xl border border-cyan-200 bg-white px-4 py-3 text-lg font-semibold tracking-[0.26em] text-slate-900 dark:border-cyan-800 dark:bg-zinc-900 dark:text-zinc-100">
                      {deviceCodeData.userCode}
                    </code>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard.writeText(deviceCodeData.userCode);
                        setMessage({ type: "success", text: "Code copied!" });
                      }}
                    >
                      Copy
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      size="sm"
                      onClick={() =>
                        window.open(
                          deviceCodeData.verificationUrl,
                          "_blank",
                          "noopener,noreferrer",
                        )
                      }
                    >
                      <Link2 className="h-4 w-4" />
                      Open OpenAI Verification
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCancelDeviceCode}
                    >
                      Cancel
                    </Button>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Waiting for authorization... (
                    {Math.floor(deviceCodeCountdown / 60)}:
                    {String(deviceCodeCountdown % 60).padStart(2, "0")}{" "}
                    remaining)
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <p className="text-sm leading-6 text-foreground">
                    Connect your OpenAI account to use OAuth-based
                    authentication. Tokens are stored securely on your instance.
                  </p>
                  <div className="flex gap-2">
                    {config?.codexOAuthStatus !== "connected" ? (
                      <Button
                        onClick={handleConnectOpenAI}
                        disabled={saving}
                        size="sm"
                      >
                        <Link2 className="h-4 w-4" />
                        Connect OpenAI
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        onClick={handleDisconnectOpenAI}
                        disabled={saving}
                        size="sm"
                      >
                        <Link2Off className="h-4 w-4" />
                        Disconnect
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.26em] text-muted-foreground">
                BYOK
              </p>
              <CardTitle className="mt-2 text-3xl">LLM Provider Keys</CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Store an API key for each provider. Switch your active provider at any time.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {BYOK_PROVIDERS.map((descriptor) => {
            const stored = config?.llmByokProviders?.find(
              (p: LlmByokProviderStatus) => p.provider === descriptor.id,
            );
            const isActive = config?.llmProvider === descriptor.id;
            const isEditing = editingProvider === descriptor.id;
            return (
              <div
                key={descriptor.id}
                className={cn(
                  "rounded-[24px] border p-5",
                  isActive
                    ? "border-cyan-300 bg-cyan-50 dark:border-cyan-700 dark:bg-cyan-950"
                    : "border-slate-200 bg-white dark:border-zinc-700 dark:bg-zinc-800",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <KeyRound className="h-4 w-4 text-muted-foreground" />
                    <span className="font-semibold text-foreground">{descriptor.label}</span>
                    {isActive && <Badge variant="success">Active</Badge>}
                    {stored?.status === "set" ? (
                      <Badge variant="success" className="flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" /> Key Set
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="flex items-center gap-1">
                        <CircleDashed className="h-3 w-3" /> No Key
                      </Badge>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {!isActive && stored?.status === "set" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={saving}
                        onClick={() => handleSetActiveProvider(descriptor.id)}
                        {...demoDisabledProps()}
                      >
                        Use this provider
                      </Button>
                    )}
                    {!isEditing && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingProvider(descriptor.id);
                          setProviderApiKey("");
                          setShowProviderKey(false);
                        }}
                        {...demoDisabledProps()}
                      >
                        {stored?.status === "set" ? "Update Key" : "Add Key"}
                      </Button>
                    )}
                    {!isEditing && stored?.status === "set" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={saving}
                        onClick={() => handleDeleteProviderKey(descriptor.id)}
                        {...demoDisabledProps()}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <div className="mt-4 space-y-2">
                    <Label htmlFor={`key-${descriptor.id}`}>API Key</Label>
                    <div className="relative">
                      <Input
                        id={`key-${descriptor.id}`}
                        type={showProviderKey ? "text" : "password"}
                        placeholder={descriptor.apiKeyPlaceholderHint ?? "Enter API key…"}
                        value={providerApiKey}
                        onChange={(e) => setProviderApiKey(e.target.value)}
                        className="pr-11"
                        autoFocus
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-1 top-1 h-9 w-9 rounded-xl"
                        onClick={() => setShowProviderKey(!showProviderKey)}
                      >
                        {showProviderKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={saving || !providerApiKey.trim()}
                        onClick={() => handleSaveProviderKey(descriptor.id)}
                      >
                        Save
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingProvider(null);
                          setProviderApiKey("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.26em] text-muted-foreground">
                Regional
              </p>
              <CardTitle className="mt-2 text-3xl">
                Preferences
              </CardTitle>
              <CardDescription className="mt-2 max-w-2xl">
                Set your timezone and language preferences.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="timezone">Timezone</Label>
              <select
                id="timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="flex h-11 w-full rounded-2xl border border-border bg-card px-4 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="language">Language</Label>
              <select
                id="language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="flex h-11 w-full rounded-2xl border border-border bg-card px-4 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving} {...demoDisabledProps()}>
          <Save className="h-4 w-4" />
          {saving ? "Saving..." : "Save Changes"}
        </Button>
      </div>
    </div>
  );
}
