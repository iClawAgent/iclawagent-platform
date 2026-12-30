import crypto from "node:crypto";
import type {
  InstanceRow,
  MemberRow,
  MemberConfigRow,
  QuotaRow,
  FlyMachineConfig,
  OrchestratorProvisionRequest,
  OrchestratorProvisionResponse,
  MemberPlan,
  InfraProvider,
} from "@iclawagent/shared";
import {
  OPENCLAW_DEFAULTS,
  SERVICE_PORTS,
  REDIS_KEYS,
  DEEP_LINK_DEFAULTS,
  PLAN_QUOTAS,
  LLM_PROVIDER_BASE_URLS,
  buildInternalEndpoint,
  resolveModelRef,
  buildOpenClawProviderConfig,
  buildCodexOAuthAgentsDefaults,
} from "@iclawagent/shared";
import { getSupabase, getRedis, getEnv } from "../env.js";
import { RollbackStack } from "../lib/rollback.js";
import { FlyMachinesClient } from "../clients/fly-machines.js";
import { FlyVolumesClient } from "../clients/fly-volumes.js";
import * as sidecarClient from "../clients/sidecar.js";
import { patchMemberOnboardingState } from "./member-onboarding-state.js";
import { setProvisionProgress } from "./provision-progress.js";
import { OPENCLAW_GATEWAY_BOOTSTRAP_CMD, FLY_SIDECAR_CMD } from "../lib/bootstrap-cmd.js";
import { getProvisioner, FlyProvisioner } from "../providers/index.js";
import type { IProvisioner } from "../providers/types.js";
import {
  seedLlmKeyringFromDb,
  type SidecarKeyTarget,
} from "./sidecar-key.js";
import {
  choosePlacement,
  reservePlacement,
  PlacementPoolExhaustedError,
} from "./server-placement.js";
import { InstanceAlreadyExistsError } from "./errors.js";

export { InstanceAlreadyExistsError };

function generateToken(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

function generateUrlSafeToken(bytes: number): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

function nextMidnightUTC(): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

function isMemberUniqueConstraintViolation(
  message?: string,
  code?: string,
): boolean {
  // Check by error code (23505 = unique_violation in PostgreSQL)
  if (code === "23505") {
    return true;
  }
  // Fallback: check by constraint name in message
  return Boolean(
    message && message.includes('unique constraint "uq_instances_member"'),
  );
}

export async function provisionInstance(
  params: OrchestratorProvisionRequest,
): Promise<OrchestratorProvisionResponse> {
  const db = getSupabase();
  const redis = getRedis();
  const rollback = new RollbackStack();
  const timings: Record<string, number> = {};

  const provider: InfraProvider = params.provider ?? "flyio";
  const flyApp = getEnv("OPENCLAW_FLY_APP", OPENCLAW_DEFAULTS.flyAppName);
  const rawImageRef = getEnv("OPENCLAW_IMAGE_REF");
  // Zeabur can't pull from registry.fly.io (private); use GHCR public mirror
  const imageRef = provider === "zeabur"
    ? rawImageRef.replace("registry.fly.io/iclaw-openclaw", "ghcr.io/iclawagent/iclaw-openclaw")
    : rawImageRef;

  // Phase 2: For Zeabur, reserve placement inside the try/rollback scope so
  // any throw after reservation (including getProvisioner throwing due to a
  // missing env var) triggers the rollback that deletes the reserved row.
  let region = params.region;
  let reusableDestroyedInstanceId: string | null = null;

  const platformBotUsername = getEnv("PLATFORM_BOT_USERNAME", "example_shared_bot");
  const platformBotToken = process.env.PLATFORM_BOT_TOKEN ?? "";
  const gatewayToken = generateToken(32);
  const hooksToken = generateToken(32);
  const sidecarAdminToken = generateToken(32);
  const deepLinkToken = generateUrlSafeToken(
    DEEP_LINK_DEFAULTS.tokenLengthBytes,
  );

  const totalStart = Date.now();

  try {
    // ── Step 0: Reserve placement (Zeabur) or idempotency guard (Fly.io) ─
    // For Zeabur: reservePlacement atomically locks a server slot AND inserts
    // the placeholder instances row. The rollback is registered immediately so
    // every subsequent throw (including getProvisioner failing) deletes the row.
    // For Fly.io: check whether an active instance already exists.
    let zeaburProjectId: string | undefined;
    let zeaburEnvironmentId: string | undefined;
    let reservedInstanceId: string | undefined;

    if (provider === "zeabur") {
      const reservation = await reservePlacement({
        memberId: params.memberId,
        preferredCode: region,
        regionHint: params.regionHint,
        allowFallback: params.allowFallback ?? true,
      });
      reservedInstanceId = reservation.instanceId;
      zeaburProjectId = reservation.projectId;
      zeaburEnvironmentId = reservation.environmentId;
      region = reservation.serverCode;

      // Register rollback immediately — any throw below this line will delete
      // the reserved row, including getProvisioner throwing due to missing env vars.
      rollback.push(`delete reserved instance ${reservedInstanceId}`, async () => {
        await db.from("instances").delete().eq("id", reservedInstanceId);
      });
    } else {
      // Fly.io path: keep legacy default fallback behavior
      region = region ?? OPENCLAW_DEFAULTS.defaultRegion;

      const { data: existing } = await db
        .from("instances")
        .select("id, status")
        .eq("member_id", params.memberId)
        .maybeSingle();

      const existingInstance = existing as
        | { id: string; status: InstanceRow["status"] }
        | null;
      if (existingInstance?.status === "destroyed") {
        reusableDestroyedInstanceId = existingInstance.id;
      }

      if (existingInstance && existingInstance.status !== "destroyed") {
        throw new InstanceAlreadyExistsError();
      }
    }

    const provisioner = getProvisioner(provider, {
      flyAppName: flyApp,
      zeaburProjectId,
      zeaburEnvironmentId,
    });

    // ── Step 1: Deep Link token ──────────────────────────────────────────
    let t = Date.now();
    const expiresAt = new Date(
      Date.now() + DEEP_LINK_DEFAULTS.ttlHours * 60 * 60 * 1000,
    ).toISOString();

    const { error: linkErr } = await db
      .from("telegram_link_tokens")
      .insert({
        token: deepLinkToken,
        member_id: params.memberId,
        bot_type: "platform",
        bot_username: platformBotUsername,
        expires_at: expiresAt,
      } as Record<string, unknown>);
    if (linkErr) throw new Error(`Deep link insert: ${linkErr.message}`);
    timings.deepLink = Date.now() - t;

    rollback.push("delete deep link token", async () => {
      await db
        .from("telegram_link_tokens")
        .delete()
        .eq("token", deepLinkToken);
    });

    // ── Step 2: Read member config for sidecar + model sync ────────────
    const { data: configData } = await db
      .from("member_configs")
      .select("llm_auth_mode, llm_provider, llm_model")
      .eq("member_id", params.memberId)
      .single();
    const memberConfig = configData as Pick<
      MemberConfigRow,
      "llm_auth_mode" | "llm_provider" | "llm_model"
    > | null;
    const llmAuthMode = memberConfig?.llm_auth_mode ?? "platform";
    const llmProvider = memberConfig?.llm_provider ?? "openai";
    const llmModel = memberConfig?.llm_model ?? "gpt-4o";
    // hasStoredApiKey: true when the member has a credential in member_llm_credentials
    // or uses codex_oauth. Checked optimistically here; the seed step confirms it.
    const hasStoredApiKey = llmAuthMode !== "api_key";
    const llmBaseUrl =
      LLM_PROVIDER_BASE_URLS[llmProvider] ?? "https://api.openai.com";

    const { data: memberTgData } = await db
      .from("members")
      .select("telegram_user_id, telegram_bot_type, email, avatar_url")
      .eq("id", params.memberId)
      .single();
    const memberTelegramState = (memberTgData as Pick<
      MemberRow,
      "telegram_user_id" | "telegram_bot_type" | "email" | "avatar_url"
    > | null) ?? {
      telegram_user_id: null,
      telegram_bot_type: "platform" as const,
      email: "",
      avatar_url: null,
    };
    const telegramUserId = memberTelegramState.telegram_user_id;

    // ── Step 3: Provision infrastructure via provider ────────────────────
    t = Date.now();
    const memberSlug = params.memberId.slice(0, 8);
    const emailName = memberTelegramState.email
      ? memberTelegramState.email.split("@")[0]
      : memberSlug;
    const displayName = `OC-${emailName}`;
    const iconUrl = memberTelegramState.avatar_url ?? undefined;

    const sidecarEnv: Record<string, string> = {
      SIDECAR_ADMIN_TOKEN: sidecarAdminToken,
      OPENCLAW_GATEWAY_TOKEN: gatewayToken,
      OPENCLAW_HOOKS_TOKEN: hooksToken,
      PORT: String(SERVICE_PORTS.sidecar),
      LLM_AUTH_MODE: llmAuthMode,
      LLM_PROVIDER: llmProvider,
      LLM_BASE_URL: llmBaseUrl,
      MEMBER_ID: params.memberId,
      LLM_API_KEY: "proxy-managed",
      // Required by sidecar /internal/skills/bird/setup-by-token (SSRF guard fails closed).
      TOKEN_CALLBACK_BASE_URL: process.env.TOKEN_CALLBACK_BASE_URL ?? "",
    };

    const commonEnv: Record<string, string> = {
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      HOSTNAME: `openclaw-${memberSlug}`,
      OPENCLAW_NAME: `openclaw-${memberSlug}`,
      OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir,
      OPENCLAW_CONFIG_PATH: OPENCLAW_DEFAULTS.configPath,
      OPENCLAW_GATEWAY_TOKEN: gatewayToken,
      OPENCLAW_PREFER_PNPM: "1",
      NODE_OPTIONS: "--max-old-space-size=1024",
      OPENCLAW_LLM_BASE_URL: `http://localhost:${SERVICE_PORTS.sidecar}/v1`,
      NODE_COMPILE_CACHE: "/var/tmp/openclaw-compile-cache",
    };

    const provisionStage =
      provider === "zeabur" ? "creating_service" : "creating_volume";
    await setProvisionProgress(
      reusableDestroyedInstanceId ?? "pending",
      provisionStage as any,
      { startedAt: new Date().toISOString() },
    ).catch(() => {});

    const resource = await provisioner.provision({
      name: memberSlug,
      displayName,
      icon: iconUrl,
      region,
      imageRef,
      env: provider === "zeabur"
        ? { ...commonEnv, ...sidecarEnv }
        : commonEnv,
      spec: params.spec ?? {},
      processes:
        provider === "flyio"
          ? [
              {
                name: "openclaw",
                cmd: [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD],
                env: { OPENCLAW_GATEWAY_TOKEN: gatewayToken },
              },
              {
                name: "sidecar",
                cmd: [...FLY_SIDECAR_CMD],
                env: sidecarEnv,
              },
            ]
          : undefined,
    });
    timings.createInfra = Date.now() - t;
    console.log(
      `[provision] ${provider} resource ${resource.resourceId} (${timings.createInfra}ms)`,
    );

    // Rollback: destroy provisioned resource
    if (resource.volumeId && provisioner instanceof FlyProvisioner) {
      rollback.push(`destroy volume ${resource.volumeId}`, () =>
        (provisioner as FlyProvisioner)
          .getVolumesClient()
          .destroy(resource.volumeId!),
      );
    }
    rollback.push(`destroy resource ${resource.resourceId}`, () =>
      provisioner.destroy(resource.resourceId, true),
    );

    // ── Step 4: Save instance record (status "provisioning") ────────────
    t = Date.now();
    const internalEndpoint = resource.internalEndpoint;
    const isFlyProvider = provider === "flyio";
    const dbPayload = {
      fly_machine_id: isFlyProvider ? resource.resourceId : null,
      fly_volume_id: isFlyProvider ? resource.volumeId : null,
      fly_app_name: flyApp,
      internal_endpoint: internalEndpoint,
      gateway_token: gatewayToken,
      hooks_token: hooksToken,
      sidecar_admin_token: sidecarAdminToken,
      image_version: imageRef,
      zeabur_service_id: isFlyProvider ? null : resource.resourceId,
      public_endpoint: resource.publicEndpoint ?? null,
    } as Record<string, unknown>;

    let instData: { id: string } | null = null;
    let instErr: { message: string } | null = null;

    if (reservedInstanceId) {
      // Zeabur: UPDATE the reserved placeholder row with infra details
      const updateResult = await db
        .from("instances")
        .update(dbPayload)
        .eq("id", reservedInstanceId)
        .select("id")
        .single();
      instData = updateResult.data as { id: string } | null;
      instErr = updateResult.error as { message: string } | null;
      console.log(
        `[provision] Updated reserved Zeabur instance ${reservedInstanceId}`,
      );
    } else if (reusableDestroyedInstanceId) {
      // Fly.io: reuse a destroyed instance row
      const payload = {
        member_id: params.memberId,
        provider,
        region,
        status: "provisioning" as const,
        ...dbPayload,
      } as Record<string, unknown>;
      const updateResult = await db
        .from("instances")
        .update(payload)
        .eq("id", reusableDestroyedInstanceId)
        .select("id")
        .single();
      instData = updateResult.data as { id: string } | null;
      instErr = updateResult.error as { message: string } | null;
      console.log(
        `[provision] Reused destroyed instance row ${reusableDestroyedInstanceId}`,
      );
    } else {
      // Fly.io: insert new instance row
      const payload = {
        member_id: params.memberId,
        provider,
        region,
        status: "provisioning" as const,
        created_at: new Date().toISOString(),
        last_health_at: null,
        ...dbPayload,
      } as Record<string, unknown>;
      const insertResult = await db
        .from("instances")
        .insert(payload)
        .select("id")
        .single();
      instData = insertResult.data as { id: string } | null;
      instErr = insertResult.error as { message: string } | null;
    }

    if (instErr || !instData) {
      if (isMemberUniqueConstraintViolation(instErr?.message, (instErr as any)?.code)) {
        throw new InstanceAlreadyExistsError();
      }
      throw new Error(`DB save instance: ${instErr?.message ?? "unknown"}`);
    }
    const inst = instData;
    timings.dbSave = Date.now() - t;
    const progressStartedAt = new Date().toISOString();

    await setProvisionProgress(inst.id, "waiting_for_machine", {
      startedAt: progressStartedAt,
    });
    await patchMemberOnboardingState(params.memberId, {
      status: "in_progress",
      current_step:
        llmAuthMode === "codex_oauth"
          ? "llm"
          : telegramUserId !== null
            ? "workspace"
            : "telegram",
      llm_provider: llmProvider,
      llm_auth_mode: llmAuthMode,
      llm_model: llmModel,
      telegram_mode: memberTelegramState.telegram_bot_type,
      instance_requested_at: progressStartedAt,
      cleaned_up_at: null,
      cleanup_action: null,
      cleanup_reason: null,
    });

    // ── Initialize Redis quota ───────────────────────────────────────────
    const { data: memberData } = await db
      .from("members")
      .select("plan")
      .eq("id", params.memberId)
      .single();
    const member = memberData as Pick<MemberRow, "plan"> | null;
    const plan: MemberPlan = member?.plan ?? "free_trial";
    const planQuota = PLAN_QUOTAS[plan];

    const { data: quotaData } = await db
      .from("quotas")
      .select("trial_expires_at")
      .eq("member_id", params.memberId)
      .single();
    const quota = quotaData as Pick<QuotaRow, "trial_expires_at"> | null;

    const trialExpiresAt = quota?.trial_expires_at
      ? String(new Date(quota.trial_expires_at).getTime())
      : "0";

    await redis.hset(`${REDIS_KEYS.quota}${params.memberId}`, {
      plan,
      dailyLimit: String(planQuota.dailyLimit),
      dailyUsed: "0",
      sidecarDailyLimit: String(planQuota.sidecarDailyLimit),
      sidecarDailyUsed: "0",
      trialExpiresAt,
      resetAt: String(new Date(nextMidnightUTC()).getTime()),
    } as Record<string, string>);

    // ── Resources committed — clear rollback ─────────────────────────────
    rollback.clear();

    timings.syncPhase = Date.now() - totalStart;
    const deepLinkUrl = `https://t.me/${platformBotUsername}?start=${deepLinkToken}`;
    console.log(
      `[provision] Instance ${inst.id} created (${timings.syncPhase}ms), background setup starting — deepLink: ${deepLinkUrl}`,
    );

    // ── Fire background setup (non-blocking) ─────────────────────────────
    const sidecarBase = `http://localhost:${SERVICE_PORTS.sidecar}/v1`;
    const isCodexOAuth = llmAuthMode === "codex_oauth";
    // Use shared helpers so prefix-guard, api-mode mapping, and Codex shape stay
    // consistent with the portal-api config-sync path (D-C: OpenClaw owns
    // request shape). Codex OAuth uses canonical openai/<model> + per-model
    // agentRuntime.id:"codex" (legacy openai-codex/* removed in OpenClaw 2026.6.x).
    const agentsDefaults = isCodexOAuth
      ? buildCodexOAuthAgentsDefaults()
      : { model: resolveModelRef(llmProvider, llmModel) };

    const gatekeeperWebhookBase = process.env.GATEKEEPER_WEBHOOK_BASE ?? "https://gatekeeper.example.com";
    const webhookUrl = `${gatekeeperWebhookBase}/wh/${platformBotUsername}`;

    const configPatchPayload = {
      channels: {
        telegram: {
          enabled: true,
          botToken: platformBotToken,
          webhookPort: OPENCLAW_DEFAULTS.webhookPort,
          webhookUrl,
          webhookSecret: hooksToken,
          dmPolicy: "allowlist",
          ...(telegramUserId ? { allowFrom: [String(telegramUserId)] } : {}),
        },
        slack: { enabled: false },
        discord: { enabled: false },
        whatsapp: { enabled: false },
      },
      hooks: {
        token: hooksToken,
        enabled: true,
        allowRequestSessionKey: true,
      },
      gateway: {
        mode: "local",
        auth: { token: gatewayToken },
      },
      tools: {
        allow: [ "exec", "process", "read", "write", "edit", "apply_patch", "web_fetch", "web_search" ],
        web: { fetch: { enabled: true } },
        exec: { security: "full", ask: "off", strictInlineEval: true }
      },
      agents: {
        defaults: agentsDefaults,
      },
      models: {
        providers: {
          anthropic: buildOpenClawProviderConfig("anthropic", sidecarBase),
          openai: buildOpenClawProviderConfig("openai", sidecarBase),
          google: buildOpenClawProviderConfig("google", sidecarBase),
        },
      },
    };

    completeProvision({
      instanceId: inst.id,
      machineId: resource.resourceId,
      sidecarAdminToken,
      gatewayToken,
      flyApp,
      configPatchRaw: JSON.stringify(configPatchPayload),
      memberId: params.memberId,
      plan,
      planQuota,
      trialExpiresAt: quota?.trial_expires_at ?? null,
      llmAuthMode,
      llmProvider,
      llmModel,
      llmApiKeyEnc: null,
      hasStoredApiKey,
      progressStartedAt,
      telegramBotType: memberTelegramState.telegram_bot_type,
      telegramUserId,
      provider,
      provisioner,
    }).catch(async (err) => {
      console.error(`[provision/bg] Failed for ${inst.id}:`, err);
      await db
        .from("instances")
        .update({ status: "error" as const })
        .eq("id", inst.id);
      await setProvisionProgress(inst.id, "failed", {
        startedAt: progressStartedAt,
        finishedAt: new Date().toISOString(),
      });
    });

    return {
      instanceId: inst.id,
      status: "provisioning" as const,
      internalEndpoint,
      provider,
    };
  } catch (err) {
    console.error("[provision] Failed, rolling back:", err);
    await rollback.execute();
    throw err;
  }
}

// ── Background provisioning ──────────────────────────────────────────────────

interface CompleteProvisionParams {
  instanceId: string;
  machineId: string;
  sidecarAdminToken: string;
  gatewayToken: string;
  flyApp: string;
  configPatchRaw: string;
  memberId: string;
  plan: MemberPlan;
  planQuota: { dailyLimit: number; sidecarDailyLimit: number };
  trialExpiresAt: string | null;
  llmAuthMode: string;
  llmProvider: string;
  llmModel: string;
  llmApiKeyEnc: string | null;
  hasStoredApiKey: boolean;
  progressStartedAt: string;
  telegramBotType: MemberRow["telegram_bot_type"];
  telegramUserId: number | null;
  provider: InfraProvider;
  provisioner: IProvisioner;
}

async function completeProvision(
  params: CompleteProvisionParams,
): Promise<void> {
  const {
    instanceId,
    machineId,
    sidecarAdminToken,
    gatewayToken,
    flyApp,
    configPatchRaw,
    memberId,
    plan,
    planQuota,
    trialExpiresAt,
    llmAuthMode,
    llmProvider,
    llmModel,
    llmApiKeyEnc,
    hasStoredApiKey,
    progressStartedAt,
    telegramBotType,
    telegramUserId,
    provider,
    provisioner,
  } = params;
  const db = getSupabase();
  const redis = getRedis();
  const isFly = provider === "flyio";
  const machines = isFly ? new FlyMachinesClient(flyApp) : null;

  console.log(`[provision/bg] Starting background setup for ${instanceId} (${provider})`);

  // ── Wait for resource ready ───────────────────────────────────────────
  await provisioner.waitForReady(machineId, 180_000);
  console.log(`[provision/bg] Resource ${machineId} ready (${provider})`);
  await setProvisionProgress(instanceId, "patching_config", {
    startedAt: progressStartedAt,
  });

  // ── Ensure OAuth credentials dir ──────────────────────────────────────
  // Paths are derived from env vars injected at provisioning time so this
  // command works for both the native state root (/root/.openclaw) and legacy
  // /data instances where OPENCLAW_STATE_DIR / OPENCLAW_CONFIG_PATH are not set.
  try {
    await provisioner.exec(
      machineId,
      [
        "sh",
        "-c",
        [
          `STATE=\${OPENCLAW_STATE_DIR:-${OPENCLAW_DEFAULTS.stateDir}}`,
          `CFG=\${OPENCLAW_CONFIG_PATH:-$STATE/openclaw.json}`,
          'chmod 666 "$CFG" 2>/dev/null',
          'mkdir -p "$STATE/credentials" && chmod 700 "$STATE/credentials"',
        ].join("; "),
      ],
      30,
    );
  } catch {
    console.warn("[provision/bg] harden permissions failed (non-fatal)");
  }

  // ── Wait for Gateway ready + apply config.patch ───────────────────────
  const GATEWAY_READY_TIMEOUT_MS = 720_000;
  const POLL_INTERVAL_MS = 30_000;
  const bgStart = Date.now();
  let configPatchOk = false;

  while (Date.now() - bgStart < GATEWAY_READY_TIMEOUT_MS) {
    try {
      if (isFly) {
        await sidecarClient.configPatch(
          machineId,
          sidecarAdminToken,
          { raw: configPatchRaw, gatewayToken },
          flyApp,
        );
      } else {
        // Zeabur: call sidecar via executeCommand (sidecar at localhost:8080)
        await sidecarExec(provisioner, machineId, "POST", "/admin/config-patch", sidecarAdminToken, {
          raw: configPatchRaw,
          gatewayToken,
        });
      }
      configPatchOk = true;
      console.log(
        `[provision/bg] config.patch succeeded (${Math.round((Date.now() - bgStart) / 1000)}s)`,
      );
      break;
    } catch (patchErr: unknown) {
      const elapsed = Math.round((Date.now() - bgStart) / 1000);
      const errMsg = patchErr instanceof Error ? patchErr.message : String(patchErr);
      console.log(
        `[provision/bg] Gateway not ready, retrying config.patch… (${elapsed}s) err=${errMsg.slice(0, 200)}`,
      );
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  if (!configPatchOk) {
    throw new Error(
      `Gateway did not become ready for config.patch within ${GATEWAY_READY_TIMEOUT_MS / 1000}s`,
    );
  }
  await setProvisionProgress(instanceId, "onboarding_openclaw", {
    startedAt: progressStartedAt,
  });

  // ── Onboard exec (non-fatal) ──────────────────────────────────────────
  try {
    const onboardCmd = [
      "openclaw", "onboard", "--non-interactive", "--mode", "local",
      "--gateway-port", String(OPENCLAW_DEFAULTS.gatewayPort),
      "--gateway-bind", "lan", "--skip-skills", "--accept-risk",
    ];
    await provisioner.exec(machineId, onboardCmd, 120);
    console.log("[provision/bg] Onboard done");
  } catch (err) {
    console.warn("[provision/bg] Onboard failed (non-fatal):", err);
  }

  await setProvisionProgress(instanceId, "syncing_auth", {
    startedAt: progressStartedAt,
  });

  // ── Sidecar quota-sync ────────────────────────────────────────────────
  try {
    const quotaPayload = { plan, dailyLimit: planQuota.dailyLimit, sidecarDailyLimit: planQuota.sidecarDailyLimit, trialExpiresAt };
    if (isFly) {
      await sidecarClient.quotaSync(machineId, sidecarAdminToken, quotaPayload, flyApp);
    } else {
      await sidecarExec(provisioner, machineId, "POST", "/admin/quota-sync", sidecarAdminToken, quotaPayload);
    }
    console.log("[provision/bg] Quota-sync done");
  } catch (err) {
    console.warn("[provision/bg] Quota-sync failed (non-fatal):", err);
  }

  // ── Seed full LLM keyring into sidecar runtime ───────────────────────
  // Reads all member_llm_credentials rows, decrypts, and pushes to sidecar
  // so every provider's key is available for instant switching.
  let keyringSeeded = false;
  if (llmAuthMode !== "codex_oauth") {
    const target = buildProvisionSidecarKeyTarget({
      instanceId,
      machineId,
      sidecarAdminToken,
      flyApp,
      provider,
      provisioner,
    });
    keyringSeeded = await seedLlmKeyringFromDb(target, memberId, llmProvider).catch((err) => {
      console.warn("[provision/bg] seedLlmKeyring failed (non-fatal):", err);
      return false;
    });
    if (keyringSeeded) {
      console.log("[provision/bg] LLM keyring seeded to sidecar");
    }
  }

  // ── Sync pending Codex OAuth tokens (native OpenClaw auth) ────────────
  if (llmAuthMode === "codex_oauth") {
    try {
      const pendingKey = `${REDIS_KEYS.pendingCodexTokens}${memberId}`;
      const rawTokens = await redis.get<string>(pendingKey);
      if (rawTokens) {
        const tokens =
          typeof rawTokens === "string" ? JSON.parse(rawTokens) : rawTokens;
        const oauthPayload = {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresIn: tokens.expiresIn,
        };
        if (isFly) {
          await sidecarClient.activateCodexOAuth(machineId, sidecarAdminToken, oauthPayload, flyApp);
        } else {
          await sidecarExec(provisioner, machineId, "POST", "/admin/activate-codex-oauth", sidecarAdminToken, oauthPayload);
        }
        await redis.del(pendingKey);
        console.log("[provision/bg] Activated Codex OAuth (native OpenClaw auth)");
      }
    } catch (err) {
      console.warn(
        "[provision/bg] Codex OAuth activation failed (non-fatal):",
        err,
      );
    }
  }

  // ── Mark instance as running ──────────────────────────────────────────
  await db
    .from("instances")
    .update({ status: "running" as const })
    .eq("id", instanceId);
  await patchMemberOnboardingState(memberId, {
    status:
      llmAuthMode !== "codex_oauth" && telegramUserId !== null
        ? "completed"
        : "in_progress",
    current_step:
      llmAuthMode === "codex_oauth"
        ? "llm"
        : telegramUserId !== null
          ? "done"
          : "telegram",
    llm_provider: llmProvider,
    llm_auth_mode: llmAuthMode,
    llm_model: llmModel,
    telegram_mode: telegramBotType,
    instance_ready_at: new Date().toISOString(),
    cleaned_up_at: null,
    cleanup_action: null,
    cleanup_reason: null,
    ...(llmAuthMode !== "codex_oauth" && (hasStoredApiKey || keyringSeeded)
      ? { llm_completed_at: progressStartedAt }
      : {}),
    ...(llmAuthMode !== "codex_oauth" && telegramUserId !== null
      ? { completed_at: new Date().toISOString() }
      : {}),
  });
  await setProvisionProgress(instanceId, "ready", {
    startedAt: progressStartedAt,
    finishedAt: new Date().toISOString(),
  });

  const elapsed = Math.round((Date.now() - bgStart) / 1000);
  console.log(
    `[provision/bg] Instance ${instanceId} is now running (${elapsed}s)`,
  );
}

// ── Helper: call sidecar HTTP API via executeCommand (for Zeabur) ────────────

async function sidecarExec(
  provisioner: IProvisioner,
  resourceId: string,
  method: string,
  path: string,
  adminToken: string,
  body?: unknown,
): Promise<string> {
  // Use curl (lightweight) instead of node -e (OOM risk on constrained containers)
  const url = `http://localhost:${SERVICE_PORTS.sidecar}${path}`;
  let shellScript: string;
  if (body) {
    const b64 = Buffer.from(JSON.stringify(body)).toString("base64");
    shellScript = `echo ${safeShellArg(b64)} | base64 -d | curl -sf -X ${method} ${safeShellArg(url)} -H 'Content-Type: application/json' -H ${safeShellArg("X-Admin-Token: " + adminToken)} -d @-`;
  } else {
    shellScript = `curl -sf -X ${method} ${safeShellArg(url)} -H 'Content-Type: application/json' -H ${safeShellArg("X-Admin-Token: " + adminToken)}`;
  }
  const cmd = ["sh", "-c", shellScript];
  const result = await provisioner.exec(resourceId, cmd, 30);
  if (result.exitCode !== 0) {
    throw new Error(`sidecar ${path} via exec failed (exit ${result.exitCode}): ${result.stdout}`);
  }
  return result.stdout;
}

function safeShellArg(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

function buildProvisionSidecarKeyTarget(args: {
  instanceId: string;
  machineId: string;
  sidecarAdminToken: string;
  flyApp: string;
  provider: InfraProvider;
  provisioner: IProvisioner;
}): SidecarKeyTarget {
  return {
    instanceId: args.instanceId,
    provider: args.provider,
    flyMachineId: args.provider === "flyio" ? args.machineId : null,
    zeaburServiceId: args.provider === "flyio" ? null : args.machineId,
    flyAppName: args.flyApp,
    sidecarAdminToken: args.sidecarAdminToken,
    zeaburProjectId:
      "zeaburProjectId" in args.provisioner
        ? (args.provisioner.zeaburProjectId as string)
        : undefined,
    zeaburEnvironmentId:
      "zeaburEnvironmentId" in args.provisioner
        ? (args.provisioner.zeaburEnvironmentId as string)
        : undefined,
  };
}
