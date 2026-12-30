"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BotType,
  DeviceCodeStartResponse,
  PortalInstanceResponse,
  PortalMemberConfigResponse,
  PortalOnboardingStateResponse,
  PortalTelegramLinkResponse,
  PortalTelegramStatusResponse,
  PortalRegionOptionsResponse,
  InfraProvider,
} from "@iclawagent/shared";
import { ApiError, api } from "@/lib/api";
import {
  DEFAULT_REGION,
  MODELS,
  STATUS_POLL_MS,
  deriveOnboardingState,
  getPrimaryBotUsername,
  getWorkspaceCopy,
  isMemberGateErrorTerminal,
  memberGateMessage,
  normaliseCodexOAuthStatus,
  type SetupMessage,
} from "@/lib/onboarding";

function getDefaultModel(provider: string): string {
  return MODELS[provider]?.[0]?.value ?? MODELS.google[0].value;
}

function getDeviceCodeErrorMessage(error?: string): string {
  switch (error) {
    case "no_running_instance":
      return "We are still preparing your workspace. Start verification again in a moment.";
    case "cloudflare_blocked":
    case "cloudflare_blocked_token":
      return "OpenAI temporarily blocked the verification request. Please try again shortly.";
    case "missing_authorization_code":
      return "We could not finish the OpenAI verification. Please start the code flow again.";
    case "missing_tokens":
      return "OpenAI verification finished without usable tokens. Please try again.";
    default:
      return "OpenAI verification did not complete. Please try again.";
  }
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function toConfig(
  nextOnboarding: PortalOnboardingStateResponse,
): PortalMemberConfigResponse {
  return {
    memberId: nextOnboarding.member.id,
    llmProvider: nextOnboarding.llm.provider,
    llmAuthMode: nextOnboarding.llm.authMode,
    llmModel: nextOnboarding.llm.model,
    llmApiKeyStatus: nextOnboarding.llm.apiKeyStatus,
    googleOAuthStatus: "disconnected",
    codexOAuthStatus: nextOnboarding.llm.codexOAuthStatus,
    timezone: "UTC",
    preferredLanguage: "en",
  };
}

function toTelegram(
  nextOnboarding: PortalOnboardingStateResponse,
): PortalTelegramStatusResponse {
  return {
    linked: nextOnboarding.telegram.linked,
    telegramUserId: nextOnboarding.telegram.telegramUserId,
    botType: nextOnboarding.telegram.botType,
    botUsername: nextOnboarding.telegram.botUsername,
  };
}

function toInstances(
  nextOnboarding: PortalOnboardingStateResponse,
): PortalInstanceResponse[] {
  if (
    !nextOnboarding.instance.exists ||
    !nextOnboarding.instance.id ||
    !nextOnboarding.instance.status ||
    !nextOnboarding.instance.region
  ) {
    return [];
  }

  return [
    {
      id: nextOnboarding.instance.id,
      status: nextOnboarding.instance.status,
      region: nextOnboarding.instance.region,
      provider: nextOnboarding.instance.provider ?? "zeabur",
      createdAt:
        nextOnboarding.instance.createdAt ?? new Date(0).toISOString(),
    },
  ];
}

export function useOnboarding(opts?: { skipMemberBootstrap?: boolean }) {
  const [member, setMember] = useState<
    PortalOnboardingStateResponse["member"] | null
  >(null);
  const [onboardingState, setOnboardingState] =
    useState<PortalOnboardingStateResponse | null>(null);
  const [config, setConfig] = useState<PortalMemberConfigResponse | null>(null);
  const [telegram, setTelegram] =
    useState<PortalTelegramStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [message, setMessage] = useState<SetupMessage | null>(null);

  const [provider, setProvider] = useState("google");
  const [model, setModel] = useState(getDefaultModel("google"));
  const [authMode, setAuthMode] = useState("platform");
  const [apiKey, setApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);

  const [telegramMode, setTelegramMode] = useState<BotType>("platform");
  const [byobToken, setByobToken] = useState("");
  const [deepLink, setDeepLink] = useState<PortalTelegramLinkResponse | null>(
    null,
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [deviceCodeData, setDeviceCodeData] =
    useState<DeviceCodeStartResponse | null>(null);
  const [deviceCodeCountdown, setDeviceCodeCountdown] = useState(0);
  const [shouldAutoStartCodex, setShouldAutoStartCodex] = useState(false);
  const [setupWasCompleteOnFirstLoad, setSetupWasCompleteOnFirstLoad] =
    useState(false);
  const [showSuccessState, setShowSuccessState] = useState(false);

  const [syncingCodex, setSyncingCodex] = useState<boolean>(false);
  const [waitingForCodexSync, setWaitingForCodexSync] = useState<boolean>(false);
  const [codexSyncTimedOut, setCodexSyncTimedOut] = useState<boolean>(false);

  const [infraProvider, setInfraProvider] = useState<InfraProvider>("zeabur");
  const [infraRegion, setInfraRegion] = useState<string>(DEFAULT_REGION);
  const [regionOptions, setRegionOptions] = useState<PortalRegionOptionsResponse | any[] | null>(null);

  const formInitializedRef = useRef(false);
  const completionCapturedRef = useRef(false);
  const autoPreparedPlatformLinkRef = useRef(false);
  // D22: on a waitlist-guard 403 the auto-resume effect below deliberately
  // leaves this ref `true`, which is what stops it re-arming and hammering
  // POST /instances with more 403s until the 60/min limiter trips.
  const autoResumedWorkspaceRef = useRef(false);

  const syncFormFromConfig = useCallback(
    (
      nextConfig: PortalMemberConfigResponse,
      nextTelegram: PortalTelegramStatusResponse | null,
    ) => {
      setProvider(nextConfig.llmProvider);
      setModel(nextConfig.llmModel);
      setAuthMode(nextConfig.llmAuthMode);
      setTelegramMode(nextTelegram?.botType ?? "platform");
      if (nextConfig.llmAuthMode !== "api_key") {
        setApiKey("");
      }
    },
    [],
  );

  const applyOnboardingState = useCallback(
    (nextOnboarding: PortalOnboardingStateResponse) => {
      const nextConfig = toConfig(nextOnboarding);
      const nextTelegram = toTelegram(nextOnboarding);
      const nextInstances = toInstances(nextOnboarding);

      setOnboardingState(nextOnboarding);
      setMember(nextOnboarding.member);
      setConfig(nextConfig);
      setTelegram(nextTelegram);
      setDeepLink(
        nextOnboarding.telegram.linked ? null : nextOnboarding.telegram.deepLink,
      );
      return { nextConfig, nextTelegram, nextInstances };
    },
    [],
  );

  const skipMemberBootstrap = opts?.skipMemberBootstrap ?? false;

  const loadInitialState = useCallback(async () => {
    setLoading(true);
    try {
      // D20: SetupGate already awaited GET /auth/me (the members-row
      // bootstrap) before mounting <SetupExperience skipMemberBootstrap />.
      // Repeating it here would double /setup's request count on the one
      // authenticated portal route mounted without rateLimiter.
      if (!skipMemberBootstrap) await api.auth.me();
      const [nextOnboarding, regions] = await Promise.all([
        api.onboarding.state(),
        // Try Phase 2 endpoint first; fall back to legacy
        api.regions.list().catch((err) => {
          console.warn("Phase 2 regions endpoint not available, trying legacy:", err);
          return api.instances.regions().catch((err2) => {
            console.error("Failed to load region options:", err2);
            return null;
          });
        })
      ]);
      if (regions) setRegionOptions(regions);
      
      const { nextConfig, nextTelegram } = applyOnboardingState(nextOnboarding);
      setShouldAutoStartCodex(
        nextOnboarding.llm.authMode === "codex_oauth" &&
          nextOnboarding.llm.codexOAuthStatus !== "connected",
      );

      if (!formInitializedRef.current) {
        syncFormFromConfig(nextConfig, nextTelegram);
        formInitializedRef.current = true;
      }
    } catch {
      setMessage({
        type: "error",
        text: "We could not load your setup state. Refresh to try again.",
      });
    } finally {
      setLoading(false);
    }
  }, [applyOnboardingState, syncFormFromConfig, skipMemberBootstrap]);

  const refreshOperationalState = useCallback(async () => {
    const nextOnboarding = await api.onboarding.state();
    const applied = applyOnboardingState(nextOnboarding);
    return { ...applied, nextOnboarding };
  }, [applyOnboardingState]);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  const derivedState = useMemo(
    () => deriveOnboardingState(onboardingState),
    [onboardingState],
  );

  useEffect(() => {
    if (loading) return;

    if (!completionCapturedRef.current) {
      setSetupWasCompleteOnFirstLoad(derivedState.setupComplete);
      completionCapturedRef.current = true;
      return;
    }

    if (!setupWasCompleteOnFirstLoad && derivedState.setupComplete) {
      setShowSuccessState(true);
      setMessage({
        type: "success",
        text: "Telegram is linked and your workspace is ready.",
      });
    }
  }, [derivedState.setupComplete, loading, setupWasCompleteOnFirstLoad]);

  useEffect(() => {
    if (!deviceCodeData) return;

    setDeviceCodeCountdown(deviceCodeData.expiresIn);

    const countdown = window.setInterval(() => {
      setDeviceCodeCountdown((current) => {
        if (current <= 1) {
          window.clearInterval(countdown);
          setDeviceCodeData(null);
          setMessage({
            type: "error",
            text: "The OpenAI verification code expired. Start the code flow again.",
          });
          return 0;
        }
        return current - 1;
      });
    }, 1000);

    return () => window.clearInterval(countdown);
  }, [deviceCodeData]);

  useEffect(() => {
    if (!deviceCodeData) return;

    // Guard against overlapping polls: one redemption can take longer than the
    // poll interval, and stacking requests races on the single-use code (the
    // loser returns a spurious token_exchange_failed). The server lock is the
    // authoritative fix; this just avoids generating the redundant requests.
    let inFlight = false;

    const poll = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const result = await api.codexOAuth.devicePoll();
          if (result.status === "completed") {
            setSyncingCodex(true);
            setDeviceCodeData(null);
            setShouldAutoStartCodex(false);
            setCodexSyncTimedOut(false);

            let connected = result.codexOAuthStatus === "connected";
            try {
              const { nextOnboarding } = await refreshOperationalState();
              connected = connected || nextOnboarding.llm.codexOAuthStatus === "connected";

              if (connected) {
                setMessage({
                  type: "success",
                  text: "OpenAI account connected. You can continue to Telegram.",
                });
              } else {
                setWaitingForCodexSync(true);
                setMessage({
                  type: "info",
                  text: "Verification saved. Your workspace is still syncing — OpenAI will finish connecting shortly.",
                });
              }
            } catch {
              setWaitingForCodexSync(true);
              setMessage({
                type: "info",
                text: "Verification saved. Reconnecting to check sync status…",
              });
            } finally {
              setSyncingCodex(false);
            }
            return;
          }

          if (result.status === "expired") {
            setDeviceCodeData(null);
            setShouldAutoStartCodex(false);
            setSyncingCodex(false);
            setWaitingForCodexSync(false);
            setMessage({
              type: "error",
              text: "The OpenAI verification code expired. Start the code flow again.",
            });
            return;
          }

          if (result.status === "error") {
            setDeviceCodeData(null);
            setShouldAutoStartCodex(false);
            setSyncingCodex(false);
            setWaitingForCodexSync(false);
            setMessage({
              type: "error",
              text: getDeviceCodeErrorMessage(result.error),
            });
          }
        } catch {
          // Keep polling; transient network failures are common here.
        } finally {
          inFlight = false;
        }
      })();
    }, Math.max(deviceCodeData.interval, 2) * 1000);

    return () => window.clearInterval(poll);
  }, [deviceCodeData, refreshOperationalState]);

  useEffect(() => {
    const shouldPollOperationalState =
      onboardingState != null &&
      onboardingState.status !== "completed" &&
      (derivedState.activeStep !== "llm" ||
        onboardingState.llm.authMode === "codex_oauth");

    if (!shouldPollOperationalState) return;

    const interval = window.setInterval(() => {
      void refreshOperationalState();
    }, STATUS_POLL_MS);

    return () => window.clearInterval(interval);
  }, [
    derivedState.activeStep,
    onboardingState,
    refreshOperationalState,
  ]);

  useEffect(() => {
    if (!waitingForCodexSync) return;

    const POLL_MS = 5_000;
    const MAX_ATTEMPTS = 30;
    let attempts = 0;
    let cancelled = false;

    const interval = window.setInterval(() => {
      void (async () => {
        if (cancelled) return;
        attempts += 1;
        try {
          const { nextOnboarding } = await refreshOperationalState();
          if (cancelled) return;
          if (nextOnboarding.llm.codexOAuthStatus === "connected") {
            setWaitingForCodexSync(false);
            setCodexSyncTimedOut(false);
            setMessage({
              type: "success",
              text: "OpenAI account connected. You can continue to Telegram.",
            });
            return;
          }
        } catch {
          // transient — keep polling until MAX_ATTEMPTS
        }

        if (attempts >= MAX_ATTEMPTS && !cancelled) {
          setWaitingForCodexSync(false);
          setCodexSyncTimedOut(true);
          setMessage({
            type: "info",
            text: "OpenAI verification is taking longer than expected. Use the Check connection status button below to retry.",
          });
        }
      })();
    }, POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [waitingForCodexSync, refreshOperationalState]);

  useEffect(() => {
    if (telegram?.linked) {
      setDeepLink(null);
      autoPreparedPlatformLinkRef.current = false;
    }
  }, [telegram?.linked]);

  useEffect(() => {
    const shouldStartCodexFlow =
      onboardingState != null &&
      shouldAutoStartCodex &&
      onboardingState.llm.authMode === "codex_oauth" &&
      onboardingState.llm.codexOAuthStatus !== "connected" &&
      onboardingState.instance.ready &&
      !deviceCodeData &&
      busyAction === null;

    if (!shouldStartCodexFlow) return;

    setShouldAutoStartCodex(false);
    setBusyAction("start-device-code");

    void (async () => {
      try {
        const nextDeviceCode = await api.codexOAuth.deviceStart();
        setDeviceCodeData(nextDeviceCode);
        setMessage({
          type: "info",
          text: "Open the OpenAI verification page and enter the code below.",
        });
      } catch (error) {
        const isNoRunningInstance =
          error instanceof ApiError && error.code === "no_running_instance";
        setShouldAutoStartCodex(isNoRunningInstance);
        setMessage({
          type: isNoRunningInstance ? "info" : "error",
          text: isNoRunningInstance
            ? "We are still warming up your workspace. OpenAI verification will appear here automatically when it is ready."
            : "We could not start OpenAI verification yet. Please try again.",
        });
      } finally {
        setBusyAction(null);
      }
    })();
  }, [
    busyAction,
    deviceCodeData,
    onboardingState,
    shouldAutoStartCodex,
  ]);

  useEffect(() => {
    autoPreparedPlatformLinkRef.current = false;
  }, [telegramMode]);

  const requestInstance = useCallback(async () => {
    try {
      await api.instances.create({ provider: infraProvider, region: infraRegion });
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.code !== "instance_already_exists"
      ) {
        // Callers decide copy via memberGateMessage and terminality via
        // isMemberGateErrorTerminal (D22). Must rethrow, never swallow, or
        // they lose the code.
        throw error;
      }
    }

    await refreshOperationalState();
  }, [refreshOperationalState]);

  useEffect(() => {
    if (!onboardingState?.resume.afterCleanup) {
      autoResumedWorkspaceRef.current = false;
      return;
    }

    if (!onboardingState.resume.message) {
      return;
    }

    setMessage((current) =>
      current === null
        ? {
            type: "info",
            text: onboardingState.resume.message ?? "",
          }
        : current,
    );
  }, [
    onboardingState?.resume.afterCleanup,
    onboardingState?.resume.message,
  ]);

  useEffect(() => {
    const shouldAutoResumeWorkspace =
      Boolean(onboardingState?.resume.needsWorkspaceRecreate) &&
      !onboardingState?.instance.exists &&
      busyAction === null &&
      !autoResumedWorkspaceRef.current;

    if (!shouldAutoResumeWorkspace) return;

    autoResumedWorkspaceRef.current = true;
    setBusyAction("resume-workspace");
    setMessage({
      type: "info",
      text:
        onboardingState?.resume.message ??
        "We cleaned up an unused workspace and are preparing it again now.",
    });

    void (async () => {
      try {
        await requestInstance();
      } catch (error) {
        // D22: on a gate 403, do NOT reset the ref — leaving it `true` is
        // what stops this effect from re-arming and re-hitting the guard.
        if (!isMemberGateErrorTerminal(error)) {
          autoResumedWorkspaceRef.current = false;
        }
        setMessage({
          type: "error",
          text:
            memberGateMessage(error) ??
            "We kept your setup choices, but could not prepare a fresh workspace yet. Please try again.",
        });
      } finally {
        setBusyAction(null);
      }
    })();
  }, [
    busyAction,
    onboardingState,
    requestInstance,
  ]);

  const prepareOfficialBotLink = useCallback(async () => {
    if (onboardingState?.telegram.botType === "byob") {
      await api.telegram.removeByob();
      await refreshOperationalState();
    }

    const nextLink = await api.telegram.link();
    setDeepLink(nextLink);
    setTelegramMode("platform");
    return nextLink;
  }, [onboardingState?.telegram.botType, refreshOperationalState]);

  useEffect(() => {
    const shouldAutoPrepareLink =
      !loading &&
      !setupWasCompleteOnFirstLoad &&
      !showSuccessState &&
      derivedState.activeStep === "telegram" &&
      telegramMode === "platform" &&
      !derivedState.telegramComplete &&
      !onboardingState?.telegram.deepLink &&
      busyAction === null &&
      !autoPreparedPlatformLinkRef.current;

    if (!shouldAutoPrepareLink) return;

    autoPreparedPlatformLinkRef.current = true;
    void (async () => {
      try {
        await prepareOfficialBotLink();
      } catch (error) {
        // D22/D11: on a gate 403, leave autoPreparedPlatformLinkRef true
        // (already set above) so this effect does not re-arm.
        setMessage({
          type: "error",
          text:
            memberGateMessage(error) ??
            "We could not prepare the Telegram deep link. Use regenerate to try again.",
        });
      }
    })();
  }, [
    busyAction,
    derivedState.activeStep,
    derivedState.telegramComplete,
    loading,
    onboardingState?.telegram.deepLink,
    prepareOfficialBotLink,
    setupWasCompleteOnFirstLoad,
    showSuccessState,
    telegramMode,
  ]);

  const handleProviderChange = useCallback(
    (nextProvider: string) => {
      setProvider(nextProvider);
      setModel(getDefaultModel(nextProvider));
      if (nextProvider !== "openai" && authMode === "codex_oauth") {
        setAuthMode("platform");
        setShouldAutoStartCodex(false);
        setDeviceCodeData(null);
      }
    },
    [authMode],
  );

  const handleAuthModeChange = useCallback((nextAuthMode: string) => {
    setAuthMode(nextAuthMode);
    setMessage(null);

    if (nextAuthMode === "codex_oauth") {
      setProvider("openai");
      if (!MODELS.openai.some((option) => option.value === model)) {
        setModel(getDefaultModel("openai"));
      }
      setShouldAutoStartCodex(false);
      setSyncingCodex(false);
      setWaitingForCodexSync(false);
      setCodexSyncTimedOut(false);
      return;
    }

    setShouldAutoStartCodex(false);
    setDeviceCodeData(null);
    setSyncingCodex(false);
    setWaitingForCodexSync(false);
    setCodexSyncTimedOut(false);
  }, [model]);

  const selectTelegramMode = useCallback((nextMode: BotType) => {
    setTelegramMode(nextMode);
    setDeepLink(null);
    setMessage(null);
    autoPreparedPlatformLinkRef.current = false;
  }, []);

  const handleInfraProviderChange = useCallback(
    (nextProvider: InfraProvider) => {
      setInfraProvider(nextProvider);
      // Handle both Phase 2 (array) and legacy (object) formats
      if (Array.isArray(regionOptions)) {
        // Phase 2: array of PortalPlacement
        if (regionOptions.length > 0) {
          setInfraRegion(regionOptions[0].code);
        }
      } else if (regionOptions && regionOptions[nextProvider]?.length > 0) {
        // Legacy: object keyed by provider
        setInfraRegion(regionOptions[nextProvider][0].code);
      }
    },
    [regionOptions],
  );

  const saveLlmChoice = useCallback(async () => {
    if (
      authMode === "api_key" &&
      !apiKey.trim() &&
      config?.llmApiKeyStatus !== "set"
    ) {
      setMessage({
        type: "error",
        text: "Enter an API key before continuing with BYOK mode.",
      });
      return;
    }

    setBusyAction("save-llm");
    setMessage(null);

    try {
      await api.members.updateConfig({
        llmProvider: provider,
        llmAuthMode: authMode,
        llmModel: model,
        ...(authMode === "api_key" && apiKey.trim()
          ? { llmApiKey: apiKey.trim() }
          : {}),
      });

      setDeviceCodeData(null);
      setShowSuccessState(false);
      setApiKey("");

      await refreshOperationalState();

      if (authMode === "codex_oauth") {
        setShouldAutoStartCodex(false);
        setMessage({
          type: "info",
          text: "AI access saved. OpenAI verification will start after you create the workspace.",
        });
      } else {
        setShouldAutoStartCodex(false);
        setMessage({
          type: "success",
          text: "AI access saved.",
        });
      }
    } catch {
      setMessage({
        type: "error",
        text: "We could not save your AI access choice. Please try again.",
      });
    } finally {
      setBusyAction(null);
    }
  }, [
    apiKey,
    authMode,
    config?.llmApiKeyStatus,
    model,
    provider,
    refreshOperationalState,
  ]);

  const regenerateLink = useCallback(async () => {
    setBusyAction("regenerate-link");
    setMessage(null);

    try {
      if (telegramMode === "platform") {
        await prepareOfficialBotLink();
      } else {
        const nextLink = await api.telegram.link();
        setDeepLink(nextLink);
      }
    } catch (error) {
      setMessage({
        type: "error",
        text: memberGateMessage(error) ?? "We could not generate a Telegram deep link. Please try again.",
      });
    } finally {
      setBusyAction(null);
    }
  }, [prepareOfficialBotLink, telegramMode]);

  const setupByob = useCallback(async () => {
    if (!byobToken.trim()) {
      setMessage({
        type: "error",
        text: "Paste your BotFather token before continuing.",
      });
      return;
    }

    setBusyAction("setup-byob");
    setMessage(null);

    try {
      await api.telegram.setupByob({ botToken: byobToken.trim() });
      setByobToken("");
      setTelegramMode("byob");
      await refreshOperationalState();
      const nextLink = await api.telegram.link();
      setDeepLink(nextLink);
      setMessage({
        type: "success",
        text: "Bot connected. Open the deep link in Telegram to finish linking.",
      });
    } catch (error) {
      // D22: memberGateMessage is consulted FIRST, ahead of the
      // invalid_bot_token branch — a 403 waitlist_not_approved must never be
      // rendered as "check your bot token" (E-M).
      const gateMessage = memberGateMessage(error);
      const isInvalidToken =
        error instanceof ApiError && error.code === "invalid_bot_token";
      setMessage({
        type: "error",
        text:
          gateMessage ??
          (isInvalidToken
            ? "That BotFather token is invalid. Check it and try again."
            : "We could not connect your bot right now. Please try again."),
      });
    } finally {
      setBusyAction(null);
    }
  }, [byobToken, refreshOperationalState]);

  const retryWorkspace = useCallback(async () => {
    setBusyAction("retry-workspace");
    setMessage(null);

    try {
      if (derivedState.currentInstance?.status === "error") {
        await api.instances.destroy(derivedState.currentInstance.id);
      }
      await requestInstance();
      setMessage({
        type: "info",
        text: "We are preparing a fresh workspace now.",
      });
    } catch (error) {
      setMessage({
        type: "error",
        text: memberGateMessage(error) ?? "We could not retry the workspace yet. Please try again.",
      });
    } finally {
      setBusyAction(null);
    }
  }, [derivedState.currentInstance, requestInstance]);

  const createInstance = useCallback(async () => {
    setBusyAction("create-instance");
    setMessage(null);
    try {
      await requestInstance();
      if (authMode === "codex_oauth") {
        setShouldAutoStartCodex(true);
        setMessage({
          type: "info",
          text: "Workspace requested. We will start OpenAI verification automatically once it is ready.",
        });
      } else {
        setMessage({
          type: "success",
          text: "Workspace requested. We are preparing it in the background.",
        });
      }
    } catch (error) {
      setMessage({
        type: "error",
        text: memberGateMessage(error) ?? "We could not create the workspace. Please try again.",
      });
    } finally {
      setBusyAction(null);
    }
  }, [authMode, requestInstance]);

  const copyDeepLink = useCallback(async () => {
    if (!deepLink) return;

    const copied = await copyText(deepLink.deepLinkUrl);
    if (!copied) return;

    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1500);
  }, [deepLink]);

  const copyVerificationCode = useCallback(async () => {
    if (!deviceCodeData) return;

    const copied = await copyText(deviceCodeData.userCode);
    if (!copied) return;

    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1500);
  }, [deviceCodeData]);

  const checkCodexStatus = useCallback(async () => {
    setBusyAction("check-codex-status");
    setMessage(null);
    try {
      const { nextOnboarding } = await refreshOperationalState();
      if (nextOnboarding.llm.codexOAuthStatus === "connected") {
        setCodexSyncTimedOut(false);
        setMessage({
          type: "success",
          text: "OpenAI account connected. You can continue to Telegram.",
        });
      } else {
        setCodexSyncTimedOut(false);
        setWaitingForCodexSync(true);
        setMessage({
          type: "info",
          text: "Still syncing — we will keep checking.",
        });
      }
    } catch {
      setMessage({
        type: "error",
        text: "We could not check the connection status. Please try again.",
      });
    } finally {
      setBusyAction(null);
    }
  }, [refreshOperationalState]);

  const workspaceCopy = useMemo(
    () => getWorkspaceCopy(derivedState.workspaceState),
    [derivedState.workspaceState],
  );
  const botUsername = getPrimaryBotUsername(telegram?.botUsername);
  const openTelegramUrl =
    deepLink?.deepLinkUrl ?? `https://t.me/${botUsername}`;

  return {
    actions: {
      checkCodexStatus,
      copyDeepLink,
      copyVerificationCode,
      createInstance,
      handleAuthModeChange,
      handleProviderChange,
      handleInfraProviderChange,
      refreshOperationalState,
      regenerateLink,
      retryWorkspace,
      saveLlmChoice,
      setApiKey,
      setByobToken,
      setInfraRegion,
      setMessage,
      setModel,
      setShowApiKey,
      selectTelegramMode,
      setupByob,
    },
    apiKey,
    authMode,
    botUsername,
    busyAction,
    byobToken,
    codexOAuthStatus: normaliseCodexOAuthStatus(config?.codexOAuthStatus),
    codexSyncTimedOut,
    config,
    copiedCode,
    copiedLink,
    deepLink,
    derivedState,
    deviceCodeCountdown,
    deviceCodeData,
    infraProvider,
    infraRegion,
    loading,
    member,
    message,
    model,
    openTelegramUrl,
    provider,
    regionOptions,
    setupWasCompleteOnFirstLoad,
    showApiKey,
    showSuccessState,
    syncingCodex,
    telegram,
    telegramMode,
    waitingForCodexSync,
    workspaceCopy,
    workspaceEtaSec: onboardingState?.instance.etaSec ?? null,
    workspaceProgressPercent: onboardingState?.instance.progressPercent ?? 0,
    workspaceRegion: derivedState.currentInstance?.region ?? DEFAULT_REGION,
    workspaceStage: onboardingState?.instance.stage ?? null,
    workspaceStatusMessage: onboardingState?.instance.statusMessage ?? null,
  };
}
