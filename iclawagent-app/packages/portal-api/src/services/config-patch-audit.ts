import type { PortalMemberConfigUpdateRequest, MemberConfigRow, SanitizedChange } from "@iclawagent/shared";
import { PORTAL_ACTIONS, buildChange, buildSecretChange, deriveSecretTransition } from "@iclawagent/shared";
import { writePortalAudit, type PortalAuditActor } from "./audit-log.js";
import type { RequestContext } from "../middleware/request-context.js";

/** One derived audit event for the BYOK credential branch of the config PATCH. */
export interface CredentialAuditEvent {
  action: string;
  outcome: "success" | "failure";
  provider: string;
  changedFields: string[];
  changes: Record<string, SanitizedChange>;
}

export interface ConfigPatchAuditParams {
  actor: PortalAuditActor;
  memberId: string;
  requestContext: RequestContext;
  body: PortalMemberConfigUpdateRequest;
  beforeConfig: Pick<
    MemberConfigRow,
    "llm_provider" | "llm_auth_mode" | "llm_model" | "timezone" | "preferred_language"
  > | null;
  syncResults: Array<{ op: string; ok: boolean }>;
  credentialAuditEvent: CredentialAuditEvent | null;
  googleExistedBefore: boolean;
}

/**
 * D10: one audit event per changed resource, sharing requestContext.requestId
 * for correlation. D11: fire-and-forget Portal sync paths record
 * outcome=success with metadata.upstreamSync='async' — never
 * await/serialize sync just to color the outcome as `partial`
 * (INC-2026-03-22-adjacent risk).
 *
 * Extracted from the `PATCH /members/me/config` route handler (Edge Case 2 —
 * `general-coding-principles.md` route-handler-size limit) so the route stays
 * thin; this is pure code movement, not a business-logic change.
 */
export async function emitConfigPatchAuditEvents(params: ConfigPatchAuditParams): Promise<void> {
  const {
    actor,
    memberId,
    requestContext,
    body,
    beforeConfig,
    syncResults,
    credentialAuditEvent,
    googleExistedBefore,
  } = params;

  const configChangedFields: string[] = [];
  const configChanges: Record<string, SanitizedChange> = {};
  if (body.llmProvider !== undefined) {
    configChangedFields.push("llm_provider");
    configChanges.llm_provider = buildChange(beforeConfig?.llm_provider ?? null, body.llmProvider);
  }
  if (body.llmAuthMode !== undefined) {
    configChangedFields.push("llm_auth_mode");
    configChanges.llm_auth_mode = buildChange(beforeConfig?.llm_auth_mode ?? null, body.llmAuthMode);
  }
  if (body.llmModel !== undefined) {
    configChangedFields.push("llm_model");
    configChanges.llm_model = buildChange(beforeConfig?.llm_model ?? null, body.llmModel);
  }
  if (configChangedFields.length > 0) {
    await writePortalAudit(
      actor,
      memberId,
      {
        action: PORTAL_ACTIONS.CONFIG_UPDATE_LLM,
        outcome: "success",
        targetType: "member_config",
        targetId: memberId,
        changedFields: configChangedFields,
        changes: configChanges,
        metadata: { upstreamSync: "async", syncOps: syncResults },
      },
      requestContext,
    );
  }

  const preferenceChangedFields: string[] = [];
  const preferenceChanges: Record<string, SanitizedChange> = {};
  if (body.timezone !== undefined) {
    preferenceChangedFields.push("timezone");
    preferenceChanges.timezone = buildChange(beforeConfig?.timezone ?? null, body.timezone);
  }
  if (body.preferredLanguage !== undefined) {
    preferenceChangedFields.push("preferred_language");
    preferenceChanges.preferred_language = buildChange(
      beforeConfig?.preferred_language ?? null,
      body.preferredLanguage,
    );
  }
  if (preferenceChangedFields.length > 0) {
    await writePortalAudit(
      actor,
      memberId,
      {
        action: PORTAL_ACTIONS.CONFIG_UPDATE_PREFERENCES,
        outcome: "success",
        targetType: "member_config",
        targetId: memberId,
        changedFields: preferenceChangedFields,
        changes: preferenceChanges,
      },
      requestContext,
    );
  }

  if (credentialAuditEvent) {
    await writePortalAudit(
      actor,
      memberId,
      {
        action: credentialAuditEvent.action,
        outcome: credentialAuditEvent.outcome,
        targetType: "member_llm_credential",
        targetId: credentialAuditEvent.provider,
        changedFields: credentialAuditEvent.changedFields,
        changes: credentialAuditEvent.changes,
        metadata: { upstreamSync: "async" },
      },
      requestContext,
    );
  }

  if (body.googleOAuthToken !== undefined) {
    const existsAfter = body.googleOAuthToken !== null;
    await writePortalAudit(
      actor,
      memberId,
      {
        action: existsAfter ? PORTAL_ACTIONS.GOOGLE_CONNECT : PORTAL_ACTIONS.GOOGLE_DISCONNECT,
        outcome: "success",
        targetType: "member_config",
        targetId: memberId,
        changedFields: ["google_oauth_token_enc"],
        changes: {
          google_oauth_token_enc: buildSecretChange(
            googleExistedBefore ? "present" : "absent",
            deriveSecretTransition(googleExistedBefore, existsAfter),
          ),
        },
      },
      requestContext,
    );
  }
}
