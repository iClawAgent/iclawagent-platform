"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GatewayStatusResponse } from "@iclawagent/shared";
import { api } from "@/lib/api";

export interface UseOpenClawGatewayOptions {
  isInstanceRunning?: boolean;
  onError?: (message: string) => void;
  onRestarted?: () => void;
}

export interface UseOpenClawGatewayResult {
  gatewayStatus: GatewayStatusResponse | null;
  /**
   * False when the last status probe could not be reached (network/API error).
   * Lets the UI show "unknown" instead of a misleading "stopped" — a probe
   * failure is not the same as a confirmed-dead gateway.
   */
  reachable: boolean;
  polling: boolean;
  restarting: boolean;
  handleRestart: () => Promise<void>;
}

export function useOpenClawGateway({
  isInstanceRunning = true,
  onError,
  onRestarted,
}: UseOpenClawGatewayOptions): UseOpenClawGatewayResult {
  const [gatewayStatus, setGatewayStatus] =
    useState<GatewayStatusResponse | null>(null);
  const [reachable, setReachable] = useState(true);
  const [polling, setPolling] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const mountedRef = useRef(true);

  const fetchGatewayStatus = useCallback(async () => {
    if (!isInstanceRunning) {
      // Not an error — the instance is simply not running, so there is nothing
      // to probe. Keep `reachable` true so the UI shows "stopped", not "unknown".
      setGatewayStatus(null);
      setReachable(true);
      return null;
    }
    try {
      const status = await api.workspace.gatewayStatus();
      if (mountedRef.current) {
        setGatewayStatus(status);
        setReachable(true);
      }
      return status;
    } catch {
      // Probe failed (timeout, API/sidecar error). We cannot conclude the
      // gateway is down — mark it unreachable so the UI shows "unknown".
      if (mountedRef.current) {
        setGatewayStatus(null);
        setReachable(false);
      }
      return null;
    }
  }, [isInstanceRunning]);

  useEffect(() => {
    mountedRef.current = true;
    fetchGatewayStatus();
    return () => {
      mountedRef.current = false;
    };
  }, [fetchGatewayStatus]);

  const pollGatewayUntilRunning = useCallback(
    async (retries = 10) => {
      setPolling(true);
      for (let i = 0; i < retries; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!mountedRef.current) return;
        const status = await fetchGatewayStatus();
        if (status?.running) {
          if (mountedRef.current) setPolling(false);
          return;
        }
      }
      if (mountedRef.current) setPolling(false);
    },
    [fetchGatewayStatus],
  );

  const handleRestart = useCallback(async () => {
    setRestarting(true);
    try {
      await api.workspace.reload();
      onRestarted?.();
      pollGatewayUntilRunning();
    } catch {
      onError?.("Failed to restart OpenClaw gateway");
    } finally {
      if (mountedRef.current) setRestarting(false);
    }
  }, [onError, onRestarted, pollGatewayUntilRunning]);

  return { gatewayStatus, reachable, polling, restarting, handleRestart };
}
