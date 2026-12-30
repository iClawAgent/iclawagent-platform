import type {
  InstanceRow,
  MemberConfigRow,
  PortalMemberConfigResponse,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis, getSupabase } from "../env.js";
import * as orch from "./orchestrator-client.js";
import { listLlmCredentialStatuses } from "./llm-credentials.js";

export type CodexOAuthStatus =
  NonNullable<PortalMemberConfigResponse["codexOAuthStatus"]>;

export async function resolveCodexOAuthStatus(
  memberId: string,
  row: MemberConfigRow,
): Promise<CodexOAuthStatus> {
  if (row.llm_auth_mode !== "codex_oauth") {
    return "disconnected";
  }

  const redis = getRedis();
  const deviceCodeSession = await redis.get(
    `${REDIS_KEYS.deviceCodeSession}${memberId}`,
  );

  if (deviceCodeSession) {
    return "pending";
  }

  // Redis pendingCodexTokens means "token exchange completed, runtime
  // activation may or may not have landed yet" — it is NOT, by itself,
  // evidence of a connected workspace. The running sidecar is the only
  // source of truth for "connected".

  const db = getSupabase();
  const { data: instanceData } = await db
    .from("instances")
    .select("id, status, created_at")
    .eq("member_id", memberId)
    .neq("status", "destroyed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const instance = instanceData as Pick<
    InstanceRow,
    "id" | "status"
  > | null;

  if (!instance) {
    return "pending";
  }

  if (instance.status === "running") {
    try {
      const status = await orch.getCodexOAuthStatus(instance.id);
      // Sidecar only reports connected when both a Codex token exists
      // AND its auth mode is codex_oauth (shared Codex-connected rule).
      return status.connected ? "connected" : "pending";
    } catch {
      return "pending";
    }
  }

  // Non-running instances cannot confirm activation. Stay "pending" until
  // the instance comes back up and the sidecar reports connected.
  return "pending";
}

export async function buildPortalMemberConfigResponse(
  memberId: string,
  row: MemberConfigRow,
): Promise<PortalMemberConfigResponse> {
  const [codexOAuthStatus, llmByokProviders] = await Promise.all([
    resolveCodexOAuthStatus(memberId, row),
    listLlmCredentialStatuses(memberId).catch(() => []),
  ]);

  // Derive legacy llmApiKeyStatus from the per-provider keyring: "set" if the
  // active provider has a stored credential.
  const activeProviderStatus = llmByokProviders.find(
    (p) => p.provider === row.llm_provider,
  );
  const llmApiKeyStatus: "set" | "not_set" = activeProviderStatus?.status === "set"
    ? "set"
    : "not_set";

  return {
    memberId: row.member_id,
    llmProvider: row.llm_provider,
    llmAuthMode: row.llm_auth_mode,
    llmModel: row.llm_model,
    llmApiKeyStatus,
    googleOAuthStatus: row.google_oauth_token_enc ? "connected" : "disconnected",
    codexOAuthStatus,
    timezone: row.timezone,
    preferredLanguage: row.preferred_language,
    llmByokProviders,
  };
}
