import type { PortalOnboardingStateResponse } from "@iclawagent/shared";
import { demoInstance } from "./instances";
import { demoMember, demoMemberConfig } from "./member";
import { demoTelegramStatus } from "./telegram";

/**
 * Fully completed on purpose: any incomplete step would make `useOnboarding`
 * poll or auto-start a write (link creation, workspace resume).
 */
export const demoOnboardingState: PortalOnboardingStateResponse = {
  status: "completed",
  currentStep: "done",
  member: { id: demoMember.id, displayName: demoMember.displayName },
  llm: {
    complete: true,
    authMode: demoMemberConfig.llmAuthMode,
    provider: demoMemberConfig.llmProvider,
    model: demoMemberConfig.llmModel,
    apiKeyStatus: "set",
    codexOAuthStatus: "disconnected",
  },
  telegram: { complete: true, ...demoTelegramStatus, deepLink: null },
  instance: {
    exists: true,
    id: demoInstance.id,
    status: demoInstance.status,
    region: demoInstance.region,
    provider: demoInstance.provider,
    createdAt: demoInstance.createdAt,
    ready: true,
    stage: "ready",
    progressPercent: 100,
    etaSec: null,
    statusMessage: "Workspace ready",
    errorCode: null,
  },
  resume: {
    afterCleanup: false,
    cleanedUpAt: null,
    cleanupAction: null,
    cleanupReason: null,
    needsWorkspaceRecreate: false,
    message: null,
  },
};
