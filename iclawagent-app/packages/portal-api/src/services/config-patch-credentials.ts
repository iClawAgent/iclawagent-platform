import type { PortalMemberConfigUpdateRequest, SanitizedChange } from "@iclawagent/shared";
import {
  LLM_PROVIDERS,
  PORTAL_ACTIONS,
  buildChange,
  buildSecretChange,
  deriveSecretTransition,
} from "@iclawagent/shared";
import { upsertLlmCredential, deleteLlmCredential, getLlmCredential } from "./llm-credentials.js";
import { syncApiKeyRotation } from "./config-sync.js";
import { writePortalAudit, type PortalAuditActor } from "./audit-log.js";
import type { CredentialAuditEvent } from "./config-patch-audit.js";
import type { ConfigPatchOutcome, BeforeConfig } from "./config-patch-types.js";
import type { RequestContext } from "../middleware/request-context.js";

export interface CredentialBranchResult {
  /** Non-null means the caller must return this outcome immediately (error/early-return branch). */
  outcome: ConfigPatchOutcome | null;
  credentialSynced: boolean;
  credentialAuditEvent: CredentialAuditEvent | null;
}

export interface ResolveLlmCredentialsParams {
  memberId: string;
  body: PortalMemberConfigUpdateRequest;
  beforeConfig: BeforeConfig;
  actor: PortalAuditActor;
  requestContext: RequestContext;
}

/**
 * Handles the `body.llmCredentials` (multi-provider BYOK) branch of
 * `PATCH /members/me/config` (Edge Case 1 — prior-existence read to derive
 * absent/present/rotated/cleared secret_state transitions, since
 * `upsertLlmCredential` does a blind upsert on the PK). Extracted from the
 * route handler (P1 fix — general-coding-principles.md route-handler-size
 * and 400-line file limits); pure code movement, no behavior change.
 */
export async function resolveLlmCredentials(
  params: ResolveLlmCredentialsParams,
): Promise<CredentialBranchResult> {
  const { memberId, body, beforeConfig, actor, requestContext } = params;

  if (body.llmCredentials === undefined) {
    return { outcome: null, credentialSynced: false, credentialAuditEvent: null };
  }

  const { provider, apiKey, baseUrl, openrouterReferer, openrouterTitle } = body.llmCredentials;
  const descriptor = LLM_PROVIDERS[provider];
  if (!descriptor) {
    return {
      outcome: { status: 400, body: { error: "unsupported_provider", provider } },
      credentialSynced: false,
      credentialAuditEvent: null,
    };
  }
  if (!descriptor.byokSupported) {
    return {
      outcome: { status: 400, body: { error: "byok_not_supported_for_provider", provider } },
      credentialSynced: false,
      credentialAuditEvent: null,
    };
  }

  // Edge Case 1: prior-existence read BEFORE the mutation — the DB does a
  // blind upsert on the PK, so absent->present/rotated/cleared cannot be
  // inferred from the verb alone.
  const priorCredential = await getLlmCredential(memberId, provider).catch(() => null);
  const existedBefore = !!priorCredential;

  if (apiKey === null) {
    // Deletion: reject if this is the active provider.
    const activeProvider = beforeConfig?.llm_provider;
    if (activeProvider === provider) {
      // High-risk credential branch (Edge Case 2): emit outcome=failure
      // before returning 409.
      await writePortalAudit(
        actor,
        memberId,
        {
          action: PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE,
          outcome: "failure",
          targetType: "member_llm_credential",
          targetId: provider,
          changedFields: ["api_key_enc"],
          metadata: { reason: "cannot_delete_active_provider_key" },
        },
        requestContext,
      );
      return {
        outcome: { status: 409, body: { error: "cannot_delete_active_provider_key", provider } },
        credentialSynced: false,
        credentialAuditEvent: null,
      };
    }
    await deleteLlmCredential(memberId, provider);
    return {
      outcome: null,
      credentialSynced: false,
      credentialAuditEvent: {
        action: PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE,
        outcome: "success",
        provider,
        changedFields: ["api_key_enc"],
        changes: {
          api_key_enc: buildSecretChange(
            existedBefore ? "present" : "absent",
            deriveSecretTransition(existedBefore, false),
          ),
        },
      },
    };
  }

  // Upsert.
  await upsertLlmCredential(memberId, provider, apiKey, { baseUrl, openrouterReferer, openrouterTitle });
  // Pre-warm sidecar cache (non-fatal: key stored in DB regardless).
  const upstreamUrl = baseUrl ?? descriptor.baseUrl;
  try {
    await syncApiKeyRotation(memberId, apiKey, upstreamUrl, provider);
  } catch {
    // non-fatal: instance may not be running
  }

  const changedFields = ["api_key_enc"];
  const changes: Record<string, SanitizedChange> = {
    api_key_enc: buildSecretChange(
      existedBefore ? "present" : "absent",
      deriveSecretTransition(existedBefore, true),
    ),
  };
  if (baseUrl !== undefined) {
    changedFields.push("base_url");
    changes.base_url = buildChange(priorCredential?.baseUrl ?? null, baseUrl);
  }
  if (openrouterReferer !== undefined) {
    changedFields.push("openrouter_referer");
    changes.openrouter_referer = buildChange(
      priorCredential?.openrouterReferer ?? null,
      openrouterReferer,
    );
  }
  if (openrouterTitle !== undefined) {
    changedFields.push("openrouter_title");
    changes.openrouter_title = buildChange(priorCredential?.openrouterTitle ?? null, openrouterTitle);
  }

  return {
    outcome: null,
    credentialSynced: true,
    credentialAuditEvent: {
      action: existedBefore ? PORTAL_ACTIONS.LLM_CREDENTIAL_ROTATE : PORTAL_ACTIONS.LLM_CREDENTIAL_UPSERT,
      outcome: "success",
      provider,
      changedFields,
      changes,
    },
  };
}
