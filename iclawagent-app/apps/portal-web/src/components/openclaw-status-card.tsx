"use client";

import { Circle, HelpCircle, Power, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useOpenClawGateway } from "@/components/use-openclaw-gateway";

interface OpenClawStatusCardProps {
  className?: string;
  isInstanceRunning?: boolean;
  onError?: (message: string) => void;
  onRestarted?: () => void;
}

export function OpenClawStatusCard({
  className,
  isInstanceRunning = true,
  onError,
  onRestarted,
}: OpenClawStatusCardProps) {
  const { gatewayStatus, reachable, polling, restarting, handleRestart } =
    useOpenClawGateway({ isInstanceRunning, onError, onRestarted });

  // A failed probe (unreachable) is not the same as a confirmed-stopped
  // gateway — surface it as "Unknown" so a transient API/sidecar error does not
  // masquerade as a dead gateway.
  const statusBadge = polling ? (
    <Badge variant="secondary" className="gap-1.5">
      <RefreshCw className="h-3 w-3 animate-spin" />
      Restarting...
    </Badge>
  ) : gatewayStatus?.running ? (
    <Badge className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400">
      <Circle className="h-2 w-2 fill-current" />
      Running
    </Badge>
  ) : !reachable && isInstanceRunning ? (
    <Badge variant="secondary" className="gap-1.5">
      <HelpCircle className="h-3 w-3" />
      Unknown
    </Badge>
  ) : (
    <Badge variant="destructive" className="gap-1.5">
      <Circle className="h-2 w-2 fill-current" />
      Stopped
    </Badge>
  );

  return (
    <Card className={cn("overflow-visible", className)}>
      <CardHeader className="border-0 bg-transparent pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-xl">OpenClaw Gateway</CardTitle>
            <CardDescription className="mt-1">
              Check and restart the OpenClaw gateway for your running instance.
            </CardDescription>
          </div>
          {statusBadge}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 pt-0 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {isInstanceRunning
            ? "Restart OpenClaw after configuration changes or when the gateway needs recovery."
            : "Start your instance before restarting OpenClaw."}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={handleRestart}
          disabled={!isInstanceRunning || restarting || polling}
          className="shrink-0"
        >
          {restarting ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Power className="h-3.5 w-3.5" />
          )}
          {restarting ? "Restarting..." : "Restart OpenClaw"}
        </Button>
      </CardContent>
    </Card>
  );
}
