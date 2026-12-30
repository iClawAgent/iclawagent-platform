"use client";

import { useState, useCallback } from "react";
import { api, ApiError } from "@/lib/api";
import type { GogAuthMode, GogService } from "@iclawagent/shared";

export type GogUiState =
  | "not_installed"
  | "installing_binary"
  | "needs_setup"
  | "pending_oauth"
  | "connected"
  | "verification_failed"
  | "disconnected";

export interface UseGogSetupReturn {
  uiState: GogUiState;
  isSubmitting: boolean;
  error: string | null;
  authorizationUrl: string | null;
  expiresAt: string | null;
  accountEmail: string | null;
  setup: (params: {
    accountEmail: string;
    authMode: GogAuthMode;
    services: GogService[];
    oauthClientJson?: unknown;
  }) => Promise<void>;
  oauthComplete: (redirectUrl: string) => Promise<void>;
  disconnect: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  reset: () => void;
}

export function useGogSetup(currentAccountEmail?: string | null): UseGogSetupReturn {
  const [uiState, setUiState] = useState<GogUiState>("not_installed");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authorizationUrl, setAuthorizationUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(currentAccountEmail ?? null);
  function reset() {
    setUiState("not_installed");
    setError(null);
    setAuthorizationUrl(null);
    setExpiresAt(null);
  }

  const refreshStatus = useCallback(async () => {
    setError(null);
    try {
      const status = await api.skills.gog.status();
      setAccountEmail(status.accountEmail ?? currentAccountEmail ?? null);

      if (status.connected) {
        setUiState("connected");
      } else if (status.installed) {
        setUiState("needs_setup");
      } else {
        setUiState("not_installed");
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "gog_status_failed";
      setError(
        code === "no_running_instance"
          ? "Please start your AI instance first."
          : "Failed to load Google connection status.",
      );
      setUiState("verification_failed");
    }
  }, [currentAccountEmail]);

  async function setup(params: {
    accountEmail: string;
    authMode: GogAuthMode;
    services: GogService[];
    oauthClientJson?: unknown;
  }) {
    setIsSubmitting(true);
    setError(null);
    setUiState("installing_binary");
    setAccountEmail(params.accountEmail);
    try {
      const result = await api.skills.gog.setup(params);
      if (result.status === "pending_oauth") {
        setAuthorizationUrl(result.authorizationUrl ?? null);
        setExpiresAt(result.expiresAt ?? null);
        setUiState("pending_oauth");
      } else if (result.status === "connected") {
        setUiState("connected");
      } else if (result.status === "needs_image_upgrade") {
        setError(result.message ?? "Setup will be available after your runtime is updated.");
        setUiState("verification_failed");
      } else {
        setError(result.message ?? "Setup failed. Please try again.");
        setUiState("verification_failed");
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "gog_setup_failed";
      if (code === "no_running_instance") {
        setError("Please start your AI instance first.");
      } else if (code === "gog_setup_in_progress") {
        setError("Another setup step is in progress. Please wait.");
      } else {
        setError("Setup failed. Please try again.");
      }
      setUiState("verification_failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function oauthComplete(redirectUrl: string) {
    if (!accountEmail) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await api.skills.gog.oauthComplete(accountEmail, redirectUrl);
      if (result.status === "connected") {
        setUiState("connected");
        setAuthorizationUrl(null);
        setExpiresAt(null);
      } else {
        const code = result.message ?? "gog_auth_check_failed";
        if (code === "oauth_state_expired") {
          setError("Authorization expired. Please restart setup.");
          setUiState("needs_setup");
        } else {
          setError("Authorization failed. Please try again.");
          setUiState("verification_failed");
        }
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "gog_oauth_complete_failed";
      setError(code === "no_running_instance" ? "Please start your AI instance first." : "Authorization failed.");
      setUiState("verification_failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function disconnect() {
    if (!accountEmail) {
      setError("Google account email is unavailable. Please refresh the connection status and try again.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await api.skills.gog.disconnect(accountEmail);
      setUiState("disconnected");
      setAccountEmail(null);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "gog_disconnect_failed";
      setError(code === "no_running_instance" ? "Please start your AI instance first." : "Disconnect failed.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return { uiState, isSubmitting, error, authorizationUrl, expiresAt, accountEmail, setup, oauthComplete, disconnect, refreshStatus, reset };
}
