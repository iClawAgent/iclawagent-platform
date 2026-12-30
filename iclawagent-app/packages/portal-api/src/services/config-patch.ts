import type { MemberConfigRow, PortalMemberConfigUpdateRequest } from "@iclawagent/shared";
import { LLM_PROVIDERS } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { buildPortalMemberConfigResponse } from "./member-config-state.js";
import {
  getMemberOnboardingState,
  patchMemberOnboardingState,
} from "./member-onboarding-state.js";
import { getLlmCredential } from "./llm-credentials.js";
import type { PortalAuditActor } from "./audit-log.js";
import { emitConfigPatchAuditEvents } from "./config-patch-audit.js";
import { resolveLlmCredentials } from "./config-patch-credentials.js";
import { syncConfigToInstance } from "./config-patch-sync.js";
import type { ConfigPatchOutcome, BeforeConfig } from "./config-patch-types.js";
import type { RequestContext } from "../middleware/request-context.js";

export interface ConfigPatchUser {
  id: string;
  email: string;
}

/**
 * Full business-logic orchestration for `PATCH /members/me/config`:
 * before-state read, BYOK credential branch (`config-patch-credentials.ts`),
 * provider-switch validation, the config upsert/update, instance config sync
 * (`config-patch-sync.ts`), audit-event emission (`config-patch-audit.ts`),
 * and onboarding-state/response assembly.
 *
 * Extracted from the route handler (P1 fix — `general-coding-principles.md`
 * route-handler-size and 400-line file limits: the handler was ~303 lines).
 * This is a pure code-movement refactor; behavior is unchanged. The route
 * handler only translates the returned `ConfigPatchOutcome` into
 * `c.json(outcome.body, outcome.status)`.
 */
export async function handleConfigPatch(
  user: ConfigPatchUser,
  body: PortalMemberConfigUpdateRequest,
  requestContext: RequestContext,
): Promise<ConfigPatchOutcome> {
  const db = getSupabase();
  const actor: PortalAuditActor = { type: "member", memberId: user.id, email: user.email };

  // Single before-snapshot read. Also used by the audit diffs — Edge Case 1
  // requires a prior-existence read anyway, so this replaces narrower reads
  // the handler used to perform separately.
  const { data: beforeConfigData } = await db
    .from("member_configs")
    .select(
      "llm_provider, llm_auth_mode, llm_model, google_oauth_token_enc, timezone, preferred_language",
    )
    .eq("member_id", user.id)
    .single();
  const beforeConfig = beforeConfigData as BeforeConfig;

  const update: Record<string, unknown> = {};
  if (body.llmProvider !== undefined) update.llm_provider = body.llmProvider;
  if (body.llmAuthMode !== undefined) update.llm_auth_mode = body.llmAuthMode;
  if (body.llmModel !== undefined) update.llm_model = body.llmModel;
  if (body.timezone !== undefined) update.timezone = body.timezone;
  if (body.preferredLanguage !== undefined) update.preferred_language = body.preferredLanguage;

  const googleExistedBefore = !!beforeConfig?.google_oauth_token_enc;
  if (body.googleOAuthToken !== undefined) {
    if (body.googleOAuthToken === null) {
      update.google_oauth_token_enc = null;
    } else {
      const { encrypt } = await import("./crypto.js");
      update.google_oauth_token_enc = encrypt(body.googleOAuthToken, user.id);
    }
  }

  // D10: one audit event per changed resource; credentialAuditEvent is
  // written later (via emitConfigPatchAuditEvents), sharing
  // requestContext.requestId with the config/preferences/google events.
  const credentialResult = await resolveLlmCredentials({
    memberId: user.id,
    body,
    beforeConfig,
    actor,
    requestContext,
  });
  if (credentialResult.outcome) return credentialResult.outcome;
  const { credentialSynced, credentialAuditEvent } = credentialResult;

  const hasConfigUpdate = Object.keys(update).length > 0;
  if (!hasConfigUpdate && body.llmCredentials === undefined) {
    return { status: 400, body: { error: "no_fields_to_update" } };
  }

  // ── Handle llmProvider switch ─────────────────────────────────────────────
  if (body.llmProvider !== undefined) {
    const descriptor = LLM_PROVIDERS[body.llmProvider];
    if (!descriptor) {
      return { status: 400, body: { error: "unsupported_provider", provider: body.llmProvider } };
    }
    const currentProvider = beforeConfig?.llm_provider;
    if (currentProvider !== body.llmProvider) {
      if (descriptor.byokSupported) {
        const stored = await getLlmCredential(user.id, body.llmProvider);
        if (!stored) {
          return {
            status: 400,
            body: { error: "missing_byok_for_provider", provider: body.llmProvider },
          };
        }
      } else if (body.llmProvider !== "google") {
        return {
          status: 400,
          body: { error: "byok_not_supported_for_provider", provider: body.llmProvider },
        };
      }
    }
  }

  if (hasConfigUpdate) {
    // Ensure the config row exists before updating.
    await db.from("member_configs").upsert(
      {
        member_id: user.id,
        llm_provider: "google",
        llm_auth_mode: "platform",
        llm_model: "gemini-2.0-flash",
        google_oauth_token_enc: null,
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
      { onConflict: "member_id", ignoreDuplicates: true },
    );

    const { error } = await db.from("member_configs").update(update).eq("member_id", user.id);
    if (error) {
      console.error("[portal-api] PATCH /members/me/config failed:", error);
      return { status: 500, body: { error: "internal_server_error" } };
    }
  }

  // ── Trigger config sync to running instance ───────────────────────────────
  const syncResults = await syncConfigToInstance(user.id, body, credentialSynced);

  const allOk = syncResults.every((r) => r.ok);
  const anyOk = syncResults.some((r) => r.ok);
  const syncStatus: "ok" | "partial" | "failed" =
    syncResults.length === 0 ? "ok" : allOk ? "ok" : anyOk ? "partial" : "failed";

  await emitConfigPatchAuditEvents({
    actor,
    memberId: user.id,
    requestContext,
    body,
    beforeConfig,
    syncResults,
    credentialAuditEvent,
    googleExistedBefore,
  });

  // Re-fetch to return updated state.
  const { data: updated } = await db
    .from("member_configs")
    .select("*")
    .eq("member_id", user.id)
    .single();

  if (!updated) return { status: 200, body: { ok: true, syncStatus } };
  const row = updated as unknown as MemberConfigRow;
  const onboardingState = await getMemberOnboardingState(user.id);

  await patchMemberOnboardingState(
    user.id,
    {
      status: onboardingState?.status ?? "in_progress",
      current_step: onboardingState?.current_step ?? "llm",
      llm_provider: row.llm_provider,
      llm_auth_mode: row.llm_auth_mode,
      llm_model: row.llm_model,
    },
    onboardingState,
  );

  const resp = await buildPortalMemberConfigResponse(user.id, row);

  return { status: 200, body: { ...resp, syncStatus } };
}
