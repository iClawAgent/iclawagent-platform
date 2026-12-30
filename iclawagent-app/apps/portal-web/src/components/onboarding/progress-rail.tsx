"use client";

import { cn } from "@/lib/utils";
import {
  getAuthModeLabel,
  getStepVisualStatus,
  getTelegramModeLabel,
  type SetupStepId,
  type WorkspaceSetupState,
} from "@/lib/onboarding";
import { Lobster } from "@/components/brand/lobster";

interface ProgressRailProps {
  activeStep: SetupStepId;
  authMode: string;
  llmComplete: boolean;
  onStepClick?: (stepId: "llm" | "telegram" | "workspace") => void;
  selectedStep?: "llm" | "telegram" | "workspace";
  telegramComplete: boolean;
  telegramMode: "platform" | "byob";
  workspaceState: WorkspaceSetupState;
  workspaceTitle: string;
}

function statusText(status: ReturnType<typeof getStepVisualStatus>): string {
  switch (status) {
    case "complete":
      return "Completed";
    case "current":
      return "Current";
    case "working":
      return "Preparing";
    case "error":
      return "Needs retry";
    default:
      return "Pending";
  }
}

function statusClasses(status: ReturnType<typeof getStepVisualStatus>): string {
  switch (status) {
    case "complete":
      return "text-emerald-600 dark:text-emerald-300";
    case "current":
      return "text-foreground";
    case "working":
      return "text-amber-600 dark:text-amber-300";
    case "error":
      return "text-red-600 dark:text-red-300";
    default:
      return "text-muted-foreground";
  }
}

export function ProgressRail({
  activeStep,
  authMode,
  llmComplete,
  onStepClick,
  selectedStep,
  telegramComplete,
  telegramMode,
  workspaceState,
  workspaceTitle,
}: ProgressRailProps) {
  const steps = [
    {
      id: "llm" as const,
      number: "01",
      label: "AI Access",
      summary: getAuthModeLabel(authMode),
      status: getStepVisualStatus({
        activeStep,
        llmComplete,
        step: "llm",
        telegramComplete,
        workspaceState,
      }),
    },
    {
      id: "telegram" as const,
      number: "02",
      label: "Telegram",
      summary: getTelegramModeLabel(telegramMode),
      status: getStepVisualStatus({
        activeStep,
        llmComplete,
        step: "telegram",
        telegramComplete,
        workspaceState,
      }),
    },
    {
      id: "workspace" as const,
      number: "03",
      label: "Workspace",
      summary: workspaceTitle,
      status: getStepVisualStatus({
        activeStep,
        llmComplete,
        step: "workspace",
        telegramComplete,
        workspaceState,
      }),
    },
  ];

  return (
    <>
      {/* Mobile: horizontal compact layout */}
      <div className="lg:hidden">
        <div className="flex items-start justify-between gap-2">
          {steps.map((step, idx) => (
            <div key={step.id} className="flex flex-1 items-start">
              <button
                type="button"
                onClick={() => onStepClick?.(step.id)}
                className={cn(
                  "flex min-w-0 flex-1 flex-col items-center gap-2 text-center transition-colors",
                  statusClasses(step.status),
                )}
              >
                <span
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-full font-mono text-xs font-bold",
                    step.status === "complete" || step.status === "current"
                      ? "bg-primary text-primary-foreground shadow-[0_0_0_4px_oklch(0.58_0.17_40_/_0.15)]"
                      : "bg-muted text-muted-foreground",
                    selectedStep === step.id && "ring-2 ring-cyan-400 dark:ring-cyan-600",
                  )}
                >
                  {Number(step.number)}
                </span>
                <span className="max-w-[96px] text-xs font-semibold leading-tight">
                  {step.label}
                </span>
              </button>
              {idx < steps.length - 1 && (
                <span className="mt-4 h-0.5 flex-1 rounded-full bg-border" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Desktop: dot + connector rail */}
      <aside className="hidden lg:block">
        <div className="sticky top-8">
          <div className="space-y-0">
            {steps.map((step, idx) => (
              <div key={step.id} className="relative flex gap-3">
                {/* connector line between steps */}
                {idx < steps.length - 1 && (
                  <div
                    className={cn(
                      "absolute left-4 top-8 h-10 w-0.5 rounded-full",
                      step.status === "complete" ? "bg-primary" : "bg-border",
                    )}
                  />
                )}
                <button
                  type="button"
                  onClick={() => onStepClick?.(step.id)}
                  className={cn(
                    "relative flex w-full items-start gap-3 rounded-2xl px-1 pb-9 text-left transition-colors",
                    statusClasses(step.status),
                  )}
                >
                  {/* status dot */}
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold",
                      step.status === "complete" || step.status === "current"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                      step.status === "current" && "shadow-[0_0_0_4px_oklch(0.58_0.17_40_/_0.15)]",
                      selectedStep === step.id && "ring-2 ring-cyan-400 dark:ring-cyan-600",
                    )}
                  >
                    {step.status === "complete" ? "✓" : Number(step.number)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mt-1 text-sm font-semibold">
                      {step.label}
                    </div>
                    <div className="mt-1 truncate text-xs text-muted-foreground">
                      {step.summary}
                    </div>
                    <div className="sr-only">{statusText(step.status)}</div>
                  </div>
                </button>
              </div>
            ))}
          </div>

          {/* Lobster help card — desktop only */}
          <div className="mt-2 flex items-start gap-3 rounded-2xl border border-border bg-card px-4 py-3">
            <div style={{ animation: "lobsterDrift 6s ease-in-out infinite" }}>
              <Lobster size={36} hue={40} tilt={-8} />
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">
                Need a hand?
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Each step takes about 30 seconds.
              </p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
