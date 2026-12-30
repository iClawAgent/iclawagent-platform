import type { PortalMemberConfigUpdateRequest } from "@iclawagent/shared";
import { LLM_PROVIDERS } from "@iclawagent/shared";
import {
  syncApiKeyRotation,
  syncModelChange,
  syncProviderChange,
  syncAuthModeChange,
} from "./config-sync.js";
import { getLlmCredential } from "./llm-credentials.js";

export interface SyncOpResult {
  op: string;
  ok: boolean;
}

/**
 * Trigger config sync to the member's running instance for `PATCH
 * /members/me/config` (Edge Case 3 / D11 — fire-and-forget: callers record
 * `outcome=success` + `metadata.upstreamSync='async'`, never await/serialize
 * sync just to color the audit outcome as `partial`, per the
 * INC-2026-03-22-adjacent risk). Extracted from the route handler; pure code
 * movement, no behavior change.
 */
export async function syncConfigToInstance(
  memberId: string,
  body: PortalMemberConfigUpdateRequest,
  credentialSynced: boolean,
): Promise<SyncOpResult[]> {
  const syncResults: SyncOpResult[] = [];

  if (body.llmAuthMode !== undefined) {
    try {
      await syncAuthModeChange(memberId, body.llmAuthMode);
      syncResults.push({ op: "authMode", ok: true });
    } catch {
      syncResults.push({ op: "authMode", ok: false });
    }
  }
  if (body.llmProvider !== undefined) {
    try {
      await syncProviderChange(memberId, body.llmProvider);
      syncResults.push({ op: "provider", ok: true });
    } catch {
      syncResults.push({ op: "provider", ok: false });
    }
    // After switching provider, sync the key for the new active provider.
    const cred = await getLlmCredential(memberId, body.llmProvider).catch(() => null);
    if (cred) {
      const descriptor = LLM_PROVIDERS[body.llmProvider];
      const upstreamUrl = cred.baseUrl ?? descriptor?.baseUrl;
      try {
        await syncApiKeyRotation(memberId, cred.apiKey, upstreamUrl, body.llmProvider);
        syncResults.push({ op: "apiKey", ok: true });
      } catch {
        syncResults.push({ op: "apiKey", ok: false });
      }
    }
  }
  if (credentialSynced) {
    // Already synced above during upsert; record as ok.
    syncResults.push({ op: "apiKey", ok: true });
  }
  if (body.llmProvider !== undefined || body.llmModel !== undefined) {
    try {
      await syncModelChange(memberId);
      syncResults.push({ op: "model", ok: true });
    } catch {
      syncResults.push({ op: "model", ok: false });
    }
  }

  return syncResults;
}
