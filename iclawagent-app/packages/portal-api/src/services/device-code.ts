import {
  REDIS_KEYS,
  SECURITY,
  OPENAI_AUTH,
  type DeviceCodeSession,
  type DeviceCodeStartResponse,
  type DeviceCodePollResponse,
  type MemberConfigRow,
} from "@iclawagent/shared";
import { getRedis, getSupabase } from "../env.js";
import { syncCodexOAuthTokens, syncModelChange } from "./config-sync.js";
import {
  getMemberOnboardingState,
  patchMemberOnboardingState,
} from "./member-onboarding-state.js";
import { resolveCodexOAuthStatus } from "./member-config-state.js";

// OpenAI's custom device auth response shapes
interface OpenAIUserCodeResponse {
  device_auth_id: string;
  user_code: string;
  usercode?: string;
  interval?: string | number;
}

interface OpenAIDeviceTokenSuccess {
  authorization_code: string;
  code_challenge: string;
  code_verifier: string;
}

interface OpenAITokenExchangeResponse {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  expires_in?: number;
}

function getClientId(): string {
  const id = process.env.OPENAI_CLIENT_ID;
  if (!id) throw new Error("OPENAI_CLIENT_ID not configured");
  return id;
}

/**
 * Initiate the OpenAI device code authorization flow.
 * Stores the session in Redis and returns the user-facing code + verification URL.
 */
export async function startDeviceCode(
  memberId: string,
): Promise<DeviceCodeStartResponse> {
  const clientId = getClientId();
  const url = `${OPENAI_AUTH.issuer}${OPENAI_AUTH.deviceCodePath}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, scope: OPENAI_AUTH.scope }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const text = await res.text();
    console.error("[device-code] OpenAI usercode request failed:", res.status, text);
    throw new Error(`openai_device_code_failed: ${res.status}`);
  }

  const data = (await res.json()) as OpenAIUserCodeResponse;
  const userCode = data.user_code ?? data.usercode;
  if (!data.device_auth_id || !userCode) {
    throw new Error("openai_device_code_missing_fields");
  }

  const interval =
    typeof data.interval === "string"
      ? parseInt(data.interval, 10)
      : data.interval ?? OPENAI_AUTH.defaultInterval;

  const ttl = SECURITY.deviceCodeMaxTtlSec;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const verificationUrl = `${OPENAI_AUTH.issuer}${OPENAI_AUTH.verificationPath}`;

  const session: DeviceCodeSession = {
    deviceAuthId: data.device_auth_id,
    userCode,
    verificationUrl,
    interval,
    expiresAt,
    memberId,
  };

  const redis = getRedis();
  const key = `${REDIS_KEYS.deviceCodeSession}${memberId}`;
  // Clear any stale completion marker from a previous flow so a restart within
  // its TTL does not short-circuit the fresh device-code session.
  await redis.del(`${REDIS_KEYS.deviceCodeCompleted}${memberId}`);
  await redis.set(key, JSON.stringify(session), { ex: ttl });

  return {
    userCode,
    verificationUrl,
    expiresIn: ttl,
    interval,
  };
}

/**
 * Poll OpenAI for the device code authorization result.
 * On success: exchanges the authorization code for tokens, syncs to Sidecar, updates DB.
 */
async function readCompletedMarker(
  redis: ReturnType<typeof getRedis>,
  completedKey: string,
): Promise<DeviceCodePollResponse | null> {
  const done = await redis.get<string>(completedKey);
  if (!done) return null;
  try {
    return (
      typeof done === "string" ? JSON.parse(done) : done
    ) as DeviceCodePollResponse;
  } catch {
    return null;
  }
}

export async function pollDeviceCode(
  memberId: string,
): Promise<DeviceCodePollResponse> {
  const redis = getRedis();
  const key = `${REDIS_KEYS.deviceCodeSession}${memberId}`;
  const lockKey = `${REDIS_KEYS.deviceCodeLock}${memberId}`;
  const completedKey = `${REDIS_KEYS.deviceCodeCompleted}${memberId}`;

  // Serialize redemption per member. The OpenAI authorization_code is single-use
  // and the portal polls on a fixed interval shorter than one redemption, so
  // without this lock two concurrent polls both redeem the code — one succeeds
  // and the other returns a spurious token_exchange_failed.
  const acquired = await redis.set(lockKey, "1", {
    nx: true,
    ex: SECURITY.deviceCodePollLockTtlSec,
  });
  if (!acquired) {
    // Another poll is mid-redemption. Surface its result if it already finished,
    // otherwise tell the client to keep waiting — never a spurious error.
    const done = await readCompletedMarker(redis, completedKey);
    return done ?? { status: "pending" };
  }

  try {
    const raw = await redis.get<string>(key);

    if (!raw) {
      // Session already consumed. If a concurrent winner completed, report that
      // result; otherwise the code genuinely expired or was never started.
      const done = await readCompletedMarker(redis, completedKey);
      if (done) return done;
      return { status: "expired", error: "no_active_session" };
    }

    const session: DeviceCodeSession =
      typeof raw === "string" ? JSON.parse(raw) : raw;

    if (new Date(session.expiresAt).getTime() < Date.now()) {
      await redis.del(key);
      return { status: "expired" };
    }

    return await redeemDeviceCode(memberId, session, redis, key, completedKey);
  } finally {
    await redis.del(lockKey);
  }
}

async function redeemDeviceCode(
  memberId: string,
  session: DeviceCodeSession,
  redis: ReturnType<typeof getRedis>,
  key: string,
  completedKey: string,
): Promise<DeviceCodePollResponse> {
  // Step 1: Poll the device token endpoint
  const pollUrl = `${OPENAI_AUTH.issuer}${OPENAI_AUTH.deviceTokenPath}`;
  console.log(`[device-code] Polling ${pollUrl} for member ${memberId}`);
  let pollRes: Response;
  try {
    pollRes = await fetch(pollUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_auth_id: session.deviceAuthId,
        user_code: session.userCode,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.warn("[device-code] Poll network error:", err);
    return { status: "pending" };
  }

  // 403/404 = authorization_pending per OpenAI's custom protocol,
  // but only if the response is JSON (not a Cloudflare challenge page).
  if (pollRes.status === 403 || pollRes.status === 404) {
    const ct = pollRes.headers.get("content-type") ?? "";
    if (ct.includes("text/html")) {
      const snippet = (await pollRes.text()).slice(0, 200);
      console.error("[device-code] Cloudflare blocked poll request:", pollRes.status, snippet);
      return { status: "error", error: "cloudflare_blocked" };
    }
    return { status: "pending" };
  }

  if (!pollRes.ok) {
    const text = await pollRes.text();
    console.error("[device-code] Poll unexpected status:", pollRes.status, text);
    return { status: "error", error: `poll_status_${pollRes.status}` };
  }

  console.log(`[device-code] Poll returned 200 for member ${memberId}, exchanging tokens...`);

  // Step 2: Parse authorization code from OpenAI
  const codeData = (await pollRes.json()) as OpenAIDeviceTokenSuccess;
  if (!codeData.authorization_code || !codeData.code_verifier) {
    console.error("[device-code] Missing authorization_code in poll response");
    return { status: "error", error: "missing_authorization_code" };
  }

  // Step 3: Exchange authorization code for actual tokens via PKCE
  const clientId = getClientId();
  const tokenUrl = `${OPENAI_AUTH.issuer}${OPENAI_AUTH.tokenExchangePath}`;
  let tokenRes: Response;
  try {
    tokenRes = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: codeData.authorization_code,
        redirect_uri: OPENAI_AUTH.deviceCallbackUri,
        client_id: clientId,
        code_verifier: codeData.code_verifier,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    console.error("[device-code] Token exchange network error:", err);
    return { status: "error", error: "token_exchange_network_error" };
  }

  if (!tokenRes.ok) {
    const text = await tokenRes.text();
    const ct = tokenRes.headers.get("content-type") ?? "";
    const errorLabel = ct.includes("text/html") ? "cloudflare_blocked_token" : "token_exchange_failed";
    console.error(`[device-code] Token exchange failed (${errorLabel}):`, tokenRes.status, text.slice(0, 300));
    await redis.del(key);
    return { status: "error", error: errorLabel };
  }

  const tokens = (await tokenRes.json()) as OpenAITokenExchangeResponse;
  if (!tokens.access_token || !tokens.refresh_token) {
    console.error("[device-code] Missing tokens in exchange response");
    await redis.del(key);
    return { status: "error", error: "missing_tokens" };
  }

  // Step 4: Persist the member's *intent* (auth mode). This survives restarts
  //         and is what surfaces the Codex OAuth choice in the portal — but it
  //         alone does NOT mean "connected". "connected" is derived from the
  //         resolver below, which consults the running sidecar.
  //         The single-use authorization_code has already been consumed by now,
  //         so a throw here must NOT leave the session live (the next poll would
  //         loop on "pending" until the 15-min TTL). Delete the session and
  //         surface an error so the client can restart cleanly.
  const db = getSupabase();
  try {
    await db
      .from("member_configs")
      .update({ llm_auth_mode: "codex_oauth" })
      .eq("member_id", memberId);
  } catch (err) {
    console.error("[device-code] Persisting auth mode failed:", err instanceof Error ? err.message : err);
    await redis.del(key);
    return { status: "error", error: "config_update_failed" };
  }

  // Step 5: Activate Codex OAuth on the instance via Orchestrator, then
  //         sync the model change. Each step is best-effort — failures mean
  //         runtime activation is deferred, but token exchange itself has
  //         already succeeded so we still return "completed" (with
  //         codexOAuthStatus === "pending").
  try {
    await syncCodexOAuthTokens(memberId, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in ?? 3600,
    });
  } catch (err) {
    console.warn("[device-code] Codex OAuth activation deferred:", err instanceof Error ? err.message : err);
  }

  try {
    await syncModelChange(memberId);
  } catch (err) {
    console.warn("[device-code] Model sync deferred:", err instanceof Error ? err.message : err);
  }

  await redis.del(key);
  console.log(`[device-code] Device code token exchange completed for member ${memberId}`);

  // Step 6: Derive the post-poll Codex state from the same resolver used by
  //         /members/me/config. Only if resolver says "connected" do we mark
  //         onboarding Step 1 complete and advance to Telegram.
  //         Wrapped in try/catch: a transient DB or orchestrator error here must
  //         not throw — the device session key is already deleted so a 500 would
  //         cause the UI poll to retry and receive "expired" instead of "completed".
  let codexOAuthStatus: "pending" | "connected" = "pending";
  try {
    const { data: cfgRow } = await db
      .from("member_configs")
      .select("*")
      .eq("member_id", memberId)
      .single();
    const memberConfig = cfgRow as MemberConfigRow | null;

    if (memberConfig) {
      const resolved = await resolveCodexOAuthStatus(memberId, memberConfig);
      codexOAuthStatus = resolved === "connected" ? "connected" : "pending";
    }

    if (codexOAuthStatus === "connected") {
      const onboardingState = await getMemberOnboardingState(memberId);
      await patchMemberOnboardingState(
        memberId,
        {
          status: onboardingState?.status ?? "in_progress",
          current_step:
            onboardingState?.current_step === "done" ? "done" : "telegram",
          llm_auth_mode: "codex_oauth",
          llm_completed_at:
            onboardingState?.llm_completed_at ?? new Date().toISOString(),
        },
        onboardingState,
      );
    }
  } catch (err) {
    console.warn("[device-code] Post-exchange status check failed (returning pending):", err instanceof Error ? err.message : err);
  }

  // Persist the result so a slower concurrent poll (or a second tab) reads this
  // success instead of racing on the now-redeemed code or seeing "expired".
  const response: DeviceCodePollResponse = { status: "completed", codexOAuthStatus };
  await redis.set(completedKey, JSON.stringify(response), {
    ex: SECURITY.deviceCodeCompletedTtlSec,
  });
  return response;
}
