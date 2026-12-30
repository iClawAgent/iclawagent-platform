"use client";

import { Circle, Play, Power, RefreshCw, Square } from "lucide-react";
import type { PortalInstanceResponse } from "@iclawagent/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Lobster } from "@/components/brand/lobster";
import { demoDisabledProps } from "@/lib/demo/config";
import { useOpenClawGateway } from "@/components/use-openclaw-gateway";

type InstanceAction = "start" | "stop" | "destroy";

interface InstanceCardProps {
  instance: PortalInstanceResponse;
  actionLoading: string | null;
  onAction: (id: string, action: InstanceAction) => void;
  onError?: (message: string) => void;
  onRestarted?: () => void;
}

export function InstanceCard({
  instance,
  actionLoading,
  onAction,
  onError,
  onRestarted,
}: InstanceCardProps) {
  const isRunning = instance.status === "running";
  const isStopped = instance.status === "stopped";
  const { gatewayStatus, polling, restarting, handleRestart } =
    useOpenClawGateway({ isInstanceRunning: isRunning, onError, onRestarted });

  const gatewayBadge = !isRunning ? (
    <Badge
      variant="outline"
      className="gap-1.5 border-border bg-transparent text-muted-foreground"
    >
      <Circle className="h-2 w-2 fill-current opacity-50" />
      Idle
    </Badge>
  ) : polling ? (
    <Badge variant="secondary" className="gap-1.5">
      <RefreshCw className="h-3 w-3 animate-spin" />
      Restarting…
    </Badge>
  ) : gatewayStatus?.running ? (
    <Badge className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400">
      <Circle className="h-2 w-2 fill-current" />
      Running
    </Badge>
  ) : (
    <Badge variant="destructive" className="gap-1.5">
      <Circle className="h-2 w-2 fill-current" />
      Stopped
    </Badge>
  );

  return (
    <Card
      className="overflow-hidden"
      style={{ borderRadius: "var(--radius-card, 20px)" }}
    >
      <CardContent className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div>
            <p className="text-sm font-semibold text-foreground">
              <span className="text-muted-foreground">Container ID:</span>{" "}
              <span className="font-mono">{instance.id.slice(0, 8)}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs uppercase text-muted-foreground">
                {instance.region}
              </span>
              {!isRunning && (
                <Badge variant="secondary" className="text-xs">
                  {instance.status}
                </Badge>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isRunning && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAction(instance.id, "stop")}
              disabled={actionLoading !== null}
              {...demoDisabledProps()}
            >
              <Square className="h-3 w-3" />
              Stop
            </Button>
          )}
          {isStopped && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAction(instance.id, "start")}
              disabled={actionLoading !== null}
              {...demoDisabledProps()}
            >
              <Play className="h-3 w-3" />
              Start
            </Button>
          )}
          <Button
            size="sm"
            variant="destructive"
            onClick={() => onAction(instance.id, "destroy")}
            disabled={actionLoading !== null}
            {...demoDisabledProps()}
          >
            Destroy
          </Button>
          {isRunning && (
            <span className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 dark:border-emerald-800 dark:bg-emerald-950/50">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: "rgba(16,185,129,1)",
                  animation: "pulseDot 2s ease-in-out infinite",
                }}
              />
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Running
              </span>
            </span>
          )}
        </div>
      </CardContent>

      <div className="border-t border-border bg-muted/30 px-5 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Lobster size={52} hue={40} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-foreground">
                  OpenClaw Runtime
                </p>
                <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  Gateway
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {isRunning
                  ? "Restart the gateway after config changes or for recovery."
                  : "Start the instance to bring the gateway online."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleRestart}
              disabled={!isRunning || restarting || polling || actionLoading !== null}
              {...demoDisabledProps()}
            >
              {restarting ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Power className="h-3.5 w-3.5" />
              )}
              {restarting ? "Restarting…" : "Restart"}
            </Button>
            {gatewayBadge}
          </div>
        </div>
      </div>
    </Card>
  );
}
