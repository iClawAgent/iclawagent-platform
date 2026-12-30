"use client";

import { useCallback, useEffect, useState } from "react";
import { ProgressRail } from "@/components/onboarding/progress-rail";
import { SetupLoading } from "@/components/onboarding/setup-loading";
import { SetupShell } from "@/components/onboarding/setup-shell";
import { StepComplete } from "@/components/onboarding/step-complete";
import { StepLlm } from "@/components/onboarding/step-llm";
import { StepTelegram } from "@/components/onboarding/step-telegram";
import { StepWorkspace } from "@/components/onboarding/step-workspace";
import { useOnboarding } from "@/hooks/use-onboarding";

type StepTab = "llm" | "telegram" | "workspace";

export interface SetupExperienceProps {
  /**
   * D20: set by `<SetupGate />`, which already awaited `GET /auth/me` (the
   * members-row bootstrap) before mounting this component. Skips the
   * duplicate call inside `useOnboarding().loadInitialState`.
   */
  skipMemberBootstrap?: boolean;
}

export function SetupExperience({ skipMemberBootstrap }: SetupExperienceProps = {}) {
  const {
    actions,
    apiKey,
    authMode,
    botUsername,
    busyAction,
    byobToken,
    codexOAuthStatus,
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
    openTelegramUrl,
    regionOptions,
    showApiKey,
    showSuccessState,
    syncingCodex,
    telegram,
    telegramMode,
    waitingForCodexSync,
    workspaceCopy,
    workspaceEtaSec,
    workspaceProgressPercent,
    workspaceStage,
    workspaceStatusMessage,
  } = useOnboarding({ skipMemberBootstrap });

  const initialTab: StepTab =
    derivedState.activeStep === "done" || derivedState.activeStep === "workspace"
      ? "workspace"
      : derivedState.activeStep === "telegram"
        ? "telegram"
        : "llm";

  const [selectedTab, setSelectedTab] = useState<StepTab>(initialTab);
  const [tabInitialized, setTabInitialized] = useState(false);

  useEffect(() => {
    if (loading || tabInitialized) return;
    const tab: StepTab =
      derivedState.activeStep === "done" || derivedState.activeStep === "workspace"
        ? "workspace"
        : derivedState.activeStep === "telegram"
          ? "telegram"
          : "llm";
    setSelectedTab(tab);
    setTabInitialized(true);
  }, [loading, tabInitialized, derivedState.activeStep]);

  const handleStepClick = useCallback((stepId: StepTab) => {
    setSelectedTab(stepId);
  }, []);

  if (loading) {
    return <SetupLoading />;
  }

  const shouldShowCompleteCard =
    showSuccessState || derivedState.activeStep === "done";

  let activeCard: React.ReactNode;

  if (shouldShowCompleteCard && selectedTab === "workspace") {
    activeCard = <StepComplete openTelegramUrl={openTelegramUrl} />;
  } else if (selectedTab === "llm") {
    activeCard = (
      <StepLlm
        apiKey={apiKey}
        authMode={authMode}
        busyAction={busyAction}
        codexOAuthStatus={codexOAuthStatus}
        codexSyncTimedOut={codexSyncTimedOut}
        config={config}
        copiedCode={copiedCode}
        deviceCodeCountdown={deviceCodeCountdown}
        deviceCodeData={deviceCodeData}
        onApiKeyChange={actions.setApiKey}
        onAuthModeChange={actions.handleAuthModeChange}
        onCheckCodexStatus={actions.checkCodexStatus}
        onCopyVerificationCode={actions.copyVerificationCode}
        onSave={actions.saveLlmChoice}
        onToggleApiKey={() => actions.setShowApiKey((current) => !current)}
        showApiKey={showApiKey}
        syncingCodex={syncingCodex}
        waitingForCodexSync={waitingForCodexSync}
      />
    );
  } else if (selectedTab === "telegram") {
    activeCard = (
      <StepTelegram
        botUsername={botUsername}
        busyAction={busyAction}
        byobToken={byobToken}
        copiedLink={copiedLink}
        deepLink={deepLink}
        onByobTokenChange={actions.setByobToken}
        onCopyLink={actions.copyDeepLink}
        onRegenerateLink={actions.regenerateLink}
        onSelectMode={actions.selectTelegramMode}
        onSetupByob={actions.setupByob}
        openTelegramUrl={openTelegramUrl}
        telegram={telegram}
        telegramMode={telegramMode}
      />
    );
  } else {
    activeCard = (
      <StepWorkspace
        busyAction={busyAction}
        currentInstance={derivedState.currentInstance}
        infraProvider={infraProvider}
        infraRegion={infraRegion}
        onCreate={actions.createInstance}
        onInfraProviderChange={actions.handleInfraProviderChange}
        onInfraRegionChange={actions.setInfraRegion}
        onRetry={actions.retryWorkspace}
        openTelegramUrl={openTelegramUrl}
        regionOptions={regionOptions}
        workspaceCopy={workspaceCopy}
        workspaceEtaSec={workspaceEtaSec}
        workspaceProgressPercent={workspaceProgressPercent}
        workspaceStage={workspaceStage}
        workspaceState={derivedState.workspaceState}
        workspaceStatusMessage={workspaceStatusMessage}
      />
    );
  }

  return (
    <SetupShell
      message={message}
      progressRail={
        <ProgressRail
          activeStep={shouldShowCompleteCard ? "done" : derivedState.activeStep}
          authMode={authMode}
          llmComplete={derivedState.llmComplete}
          onStepClick={handleStepClick}
          selectedStep={selectedTab}
          telegramComplete={derivedState.telegramComplete}
          telegramMode={telegramMode}
          workspaceState={derivedState.workspaceState}
          workspaceTitle={workspaceCopy.title}
        />
      }
      title={
        member?.displayName
          ? `Set up iClawAgent, ${member.displayName}`
          : "Set up iClawAgent"
      }
    >
      {activeCard}
    </SetupShell>
  );
}
