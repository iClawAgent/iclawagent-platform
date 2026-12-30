// ============================================================================
// iClawAgent Shared Types — Phase 1
// ============================================================================

// ----------------------------------------------------------------------------
// Enums & Literals (matching DB enums in 00001_initial_schema.sql)
// ----------------------------------------------------------------------------

export type MemberPlan = "free_trial" | "plus" | "pro";
export type MemberStatus = "active" | "disabled";

/**
 * DB-level waitlist_entries.status (TEXT + CHECK, not a PG enum — D1). Only
 * "pending" and "approved" exist as of migration 00016; a future "rejected"
 * value is a re-runnable drop/recreate CHECK, not an ALTER TYPE.
 */
export type WaitlistStatus = "pending" | "approved";
/** Wire-level status: adds "none" for a member with no waitlist_entries row (or the flag off). */
export type PortalWaitlistStatus = WaitlistStatus | "none";

export type InstanceStatus =
  | "provisioning"
  | "running"
  | "stopped"
  | "error"
  | "destroyed";

export type ZeaburServerStatus =
  | "active"
  | "draining"
  | "retired"
  | "provisioning";

export type BackupStatus = "creating" | "completed" | "failed" | "deleting";

export type InfraProvider = "flyio" | "zeabur";

export interface ProviderSpec {
  cpuKind?: string;
  cpus?: number;
  memoryMb?: number;
  volumeSizeGb?: number;
}

export type ProvisioningStage =
  | "queued"
  | "creating_volume"
  | "creating_machine"
  | "creating_service"
  | "waiting_for_machine"
  | "onboarding_openclaw"
  | "patching_config"
  | "syncing_auth"
  | "ready"
  | "failed";

export type BotType = "platform" | "byob";
export type ByobStatus = "active" | "disconnected" | "token_invalid";
export type AdminRole = "admin";
export type MemberOnboardingStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "abandoned";
export type MemberOnboardingCleanupAction = "destroyed" | "stopped";
export type MemberOnboardingCleanupReason =
  | "stale_provisioning"
  | "idle_before_telegram";

/** @deprecated Phase 0 naming — use MemberPlan instead */
export type QuotaPlan = MemberPlan;

// Fly.io Machine lifecycle states (from Machines API)
export type MachineState =
  | "created"
  | "starting"
  | "started"
  | "stopping"
  | "stopped"
  | "replacing"
  | "destroying"
  | "destroyed";

// ----------------------------------------------------------------------------
// Supabase DB Row Types (1:1 with tables)
// ----------------------------------------------------------------------------

export interface MemberRow {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  plan: MemberPlan;
  status: MemberStatus;
  paddle_customer_id: string | null;
  paddle_subscription_id: string | null;
  newebpay_merchant_order_no: string | null;
  telegram_user_id: number | null;
  telegram_bot_type: BotType;
  subscription_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemberConfigRow {
  member_id: string;
  llm_provider: string;
  llm_auth_mode: string;
  llm_model: string;
  /** @deprecated Dropped in migration 00014. Column no longer exists in DB. */
  llm_api_key_enc?: string | null;
  google_oauth_token_enc: string | null;
  timezone: string;
  preferred_language: string;
  created_at: string;
  updated_at: string;
}

/** Per-provider encrypted API key entry for a member. */
export interface MemberLlmCredentialRow {
  member_id: string;
  provider: string;
  api_key_enc: string;
  base_url: string | null;
  openrouter_referer: string | null;
  openrouter_title: string | null;
  created_at: string;
  updated_at: string;
}

/** Status entry for a single provider's BYOK credential. */
export interface LlmByokProviderStatus {
  provider: string;
  status: "set" | null;
  updated_at: string | null;
}

export interface MemberTelegramBotRow {
  id: string;
  member_id: string;
  bot_id: number;
  bot_username: string;
  bot_token_enc: string;
  webhook_secret: string;
  webhook_url: string;
  status: ByobStatus;
  created_at: string;
  updated_at: string;
}

export interface QuotaRow {
  member_id: string;
  daily_limit: number;
  daily_used: number;
  sidecar_daily_limit: number;
  sidecar_daily_used: number;
  trial_expires_at: string | null;
  reset_at: string;
  created_at: string;
  updated_at: string;
}

export interface InstanceRow {
  id: string;
  member_id: string;
  fly_machine_id: string | null;
  fly_volume_id: string | null;
  fly_app_name: string;
  provider: InfraProvider;
  region: string;
  status: InstanceStatus;
  internal_endpoint: string;
  gateway_token: string;
  hooks_token: string;
  sidecar_admin_token: string;
  image_version: string;
  created_at: string;
  last_health_at: string | null;
  zeabur_service_id: string | null;
  zeabur_project_id: string | null;
  zeabur_environment_id: string | null;
  public_endpoint: string | null;
  last_restored_at: string | null;
  last_backup_id: string | null;
}

export interface ZeaburServerRow {
  id: string;
  code: string;
  label: string;
  cloud: string;
  region_hint: string | null;
  project_id: string;
  environment_id: string;
  zeabur_server_id: string | null;
  max_instances: number;
  status: ZeaburServerStatus;
  created_at: string;
  updated_at: string;
  notes: string | null;
}

export interface ZeaburServerLoadRow {
  id: string;
  code: string;
  label: string;
  cloud: string;
  region_hint: string | null;
  project_id: string;
  environment_id: string;
  max_instances: number;
  status: ZeaburServerStatus;
  live_instance_count: number;
  free_slots: number;
}

// Phase 2: Portal-facing placement DTO — NO internal Zeabur IDs.
export interface PortalPlacement {
  code: string;
  label: string;
  cloud: string;
  regionHint: string | null;
  available: boolean;
}

// Phase 2: Backoffice-facing DTO — FULL row + live load.
export interface BackofficeZeaburServer {
  id: string;
  code: string;
  label: string;
  cloud: string;
  regionHint: string | null;
  projectId: string;
  environmentId: string;
  zeaburServerId: string | null;
  maxInstances: number;
  status: ZeaburServerStatus;
  liveInstanceCount: number;
  freeSlots: number;
  createdAt: string;
  updatedAt: string;
  notes: string | null;
}

export interface CreateZeaburServerRequest {
  code: string;
  label: string;
  cloud: string;
  regionHint?: string | null;
  projectId: string;
  environmentId: string;
  maxInstances: number;
  notes?: string | null;
}

export interface PatchZeaburServerRequest {
  label?: string;
  cloud?: string;
  regionHint?: string | null;
  maxInstances?: number;
  status?: "active" | "draining";
  notes?: string | null;
}

export interface MemberBackupRow {
  id: string;
  member_id: string;
  instance_id: string | null;
  status: BackupStatus;
  label: string | null;
  storage_key: string;
  size_bytes: number | null;
  checksum_sha256: string | null;
  file_count: number | null;
  openclaw_version: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
  expires_at: string | null;
}

export interface TelegramLinkTokenRow {
  id: string;
  token: string;
  member_id: string;
  bot_type: BotType;
  bot_username: string;
  expires_at: string;
  created_at: string;
}

export interface MemberOnboardingStateRow {
  member_id: string;
  status: MemberOnboardingStatus;
  current_step: "llm" | "telegram" | "workspace" | "done";
  llm_provider: string | null;
  llm_auth_mode: string | null;
  llm_model: string | null;
  telegram_mode: BotType;
  llm_completed_at: string | null;
  instance_requested_at: string | null;
  instance_ready_at: string | null;
  telegram_linked_at: string | null;
  completed_at: string | null;
  cleaned_up_at: string | null;
  cleanup_action: MemberOnboardingCleanupAction | null;
  cleanup_reason: MemberOnboardingCleanupReason | null;
  created_at: string;
  updated_at: string;
}

/** Backoffice admin user */
export interface UserRow {
  id: string;
  email: string;
  role: AdminRole;
  created_at: string;
}

// ----------------------------------------------------------------------------
// Audit Log Row Types (migration 00015) — see packages/shared/src/audit.ts
// for the action registry, field classification, and redaction helpers.
// ----------------------------------------------------------------------------

/** Portal-domain audit event (member self-service actions + payment webhooks). */
export interface PortalAuditLogRow {
  id: string;
  occurred_at: string;
  created_at: string;
  request_id: string | null;
  session_id: string | null;
  actor_type: "member" | "payment_provider" | "system";
  actor_member_id: string | null;
  actor_email: string | null;
  member_id: string | null;
  member_id_snapshot: string;
  /** PII: never SELECTed and never exposed in any read DTO on any surface (D-email, backoffice-audit-log-read handoff). */
  member_email_snapshot: string | null;
  action: string;
  category: string;
  outcome: "success" | "failure" | "denied" | "partial";
  target_type: string;
  target_id: string | null;
  target: Record<string, unknown>;
  changed_fields: string[];
  changes: Record<string, unknown>;
  metadata: Record<string, unknown>;
  schema_version: number;
  source: string;
  /** Always NULL in Phase 1 (D13) — never a spoofable x-forwarded-for value. */
  ip_address: string | null;
  user_agent: string | null;
}

/** Backoffice-domain audit event (admin operational actions + denied-access security events). */
export interface BackofficeAuditLogRow {
  id: string;
  occurred_at: string;
  created_at: string;
  request_id: string | null;
  session_id: string | null;
  actor_type: "admin" | "supabase_user" | "system";
  actor_user_id: string | null;
  /** Immutable snapshot; NOT NULL only for actor_type='admin' (enforced by CHECK, not column NOT NULL). */
  actor_user_id_snapshot: string | null;
  actor_supabase_user_id: string | null;
  /** PII gate binds the Portal member-facing read surface only; the admin-only Backoffice read API exposes actor_email for accountability (D-email, backoffice-audit-log-read handoff). */
  actor_email: string | null;
  actor_role: string | null;
  target_member_id: string | null;
  action: string;
  category: string;
  outcome: "success" | "failure" | "denied" | "partial";
  target_type: string;
  target_id: string | null;
  target: Record<string, unknown>;
  changed_fields: string[];
  changes: Record<string, unknown>;
  metadata: Record<string, unknown>;
  schema_version: number;
  source: string;
  /** Always NULL in Phase 1 (D13) — never a spoofable x-forwarded-for value. */
  ip_address: string | null;
  user_agent: string | null;
}

// ----------------------------------------------------------------------------
// Waitlist Row Types (migration 00016) — see requirement doc and the
// waitlist-whitelist-requirement system-development handoff.
// ----------------------------------------------------------------------------

export interface WaitlistEntryRow {
  member_id: string;
  status: WaitlistStatus;
  applied_at: string;
  approved_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Safe view of member_configs (no encrypted fields) */
export interface MemberConfigSafeView {
  member_id: string;
  llm_provider: string;
  llm_auth_mode: string;
  llm_model: string;
  google_status: "connected" | "disconnected";
  timezone: string;
  preferred_language: string;
  created_at: string;
  updated_at: string;
  /** Per-provider BYOK credential status list. */
  llm_byok_providers?: LlmByokProviderStatus[];
}

// ----------------------------------------------------------------------------
// Supabase Database Schema (for createClient<Database>())
// ----------------------------------------------------------------------------

export interface Database {
  public: {
    Tables: {
      members: {
        Row: MemberRow;
        Insert: Omit<MemberRow, "created_at" | "updated_at"> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<MemberRow, "id" | "created_at">>;
        Relationships: [];
      };
      member_configs: {
        Row: MemberConfigRow;
        Insert: Omit<MemberConfigRow, "created_at" | "updated_at"> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<MemberConfigRow, "member_id" | "created_at">>;
        Relationships: [];
      };
      member_telegram_bots: {
        Row: MemberTelegramBotRow;
        Insert: Omit<MemberTelegramBotRow, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<MemberTelegramBotRow, "id" | "member_id" | "created_at">>;
        Relationships: [];
      };
      quotas: {
        Row: QuotaRow;
        Insert: Omit<QuotaRow, "created_at" | "updated_at"> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<QuotaRow, "member_id" | "created_at">>;
        Relationships: [];
      };
      instances: {
        Row: InstanceRow;
        Insert: Omit<
          InstanceRow,
          | "id"
          | "created_at"
          | "last_health_at"
          | "provider"
          | "zeabur_service_id"
          | "zeabur_project_id"
          | "zeabur_environment_id"
          | "public_endpoint"
          | "last_restored_at"
          | "last_backup_id"
        > & {
          id?: string;
          created_at?: string;
          last_health_at?: string | null;
          provider?: InfraProvider;
          zeabur_service_id?: string | null;
          zeabur_project_id?: string | null;
          zeabur_environment_id?: string | null;
          public_endpoint?: string | null;
          last_restored_at?: string | null;
          last_backup_id?: string | null;
        };
        Update: Partial<Omit<InstanceRow, "id" | "member_id" | "created_at">>;
        Relationships: [];
      };
      member_backups: {
        Row: MemberBackupRow;
        Insert: Omit<MemberBackupRow, "id" | "created_at" | "completed_at" | "expires_at"> & {
          id?: string;
          created_at?: string;
          completed_at?: string | null;
          expires_at?: string | null;
        };
        Update: Partial<Omit<MemberBackupRow, "id" | "member_id" | "created_at">>;
        Relationships: [];
      };
      telegram_link_tokens: {
        Row: TelegramLinkTokenRow;
        Insert: Omit<TelegramLinkTokenRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<TelegramLinkTokenRow, "id" | "created_at">>;
        Relationships: [];
      };
      member_onboarding_states: {
        Row: MemberOnboardingStateRow;
        Insert: Omit<MemberOnboardingStateRow, "created_at" | "updated_at"> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<MemberOnboardingStateRow, "member_id" | "created_at">
        >;
        Relationships: [];
      };
      member_llm_credentials: {
        Row: MemberLlmCredentialRow;
        Insert: Omit<MemberLlmCredentialRow, "created_at" | "updated_at"> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<MemberLlmCredentialRow, "member_id" | "provider" | "created_at">>;
        Relationships: [];
      };
      member_skill_connections: {
        Row: MemberSkillConnectionRow;
        Insert: Omit<MemberSkillConnectionRow, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<MemberSkillConnectionRow, "id" | "member_id" | "created_at">>;
        Relationships: [];
      };
      users: {
        Row: UserRow;
        Insert: Omit<UserRow, "created_at"> & { created_at?: string };
        Update: Partial<Omit<UserRow, "id" | "created_at">>;
        Relationships: [];
      };
      portal_audit_logs: {
        Row: PortalAuditLogRow;
        Insert: Omit<
          PortalAuditLogRow,
          | "id"
          | "occurred_at"
          | "created_at"
          | "actor_type"
          | "outcome"
          | "target"
          | "changed_fields"
          | "changes"
          | "metadata"
          | "schema_version"
          | "source"
        > & {
          id?: string;
          occurred_at?: string;
          created_at?: string;
          actor_type?: PortalAuditLogRow["actor_type"];
          outcome?: PortalAuditLogRow["outcome"];
          target?: Record<string, unknown>;
          changed_fields?: string[];
          changes?: Record<string, unknown>;
          metadata?: Record<string, unknown>;
          schema_version?: number;
          source?: string;
        };
        Update: Partial<Omit<PortalAuditLogRow, "id" | "created_at">>;
        Relationships: [];
      };
      backoffice_audit_logs: {
        Row: BackofficeAuditLogRow;
        Insert: Omit<
          BackofficeAuditLogRow,
          | "id"
          | "occurred_at"
          | "created_at"
          | "actor_type"
          | "outcome"
          | "target"
          | "changed_fields"
          | "changes"
          | "metadata"
          | "schema_version"
          | "source"
        > & {
          id?: string;
          occurred_at?: string;
          created_at?: string;
          actor_type?: BackofficeAuditLogRow["actor_type"];
          outcome?: BackofficeAuditLogRow["outcome"];
          target?: Record<string, unknown>;
          changed_fields?: string[];
          changes?: Record<string, unknown>;
          metadata?: Record<string, unknown>;
          schema_version?: number;
          source?: string;
        };
        Update: Partial<Omit<BackofficeAuditLogRow, "id" | "created_at">>;
        Relationships: [];
      };
      waitlist_entries: {
        Row: WaitlistEntryRow;
        Insert: Omit<
          WaitlistEntryRow,
          "status" | "applied_at" | "approved_at" | "approved_by" | "created_at" | "updated_at"
        > & {
          status?: WaitlistStatus;
          applied_at?: string;
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<WaitlistEntryRow, "member_id" | "created_at">>;
        Relationships: [];
      };
    };
    Views: {
      member_configs_safe: {
        Row: MemberConfigSafeView;
        Relationships: [];
      };
    };
    Functions: Record<string, never>;
    Enums: {
      member_plan: MemberPlan;
      member_status: MemberStatus;
      instance_status: InstanceStatus;
      bot_type: BotType;
      byob_status: ByobStatus;
      admin_role: AdminRole;
      backup_status: BackupStatus;
    };
  };
}

// ----------------------------------------------------------------------------
// Redis Quota Hash (stored at quota:{memberId})
// All values are stringified numbers/timestamps in Redis.
// ----------------------------------------------------------------------------

export interface RedisQuotaHash {
  plan: MemberPlan;
  dailyLimit: string;
  dailyUsed: string;
  sidecarDailyLimit: string;
  sidecarDailyUsed: string;
  trialExpiresAt: string;
  resetAt: string;
}

// ----------------------------------------------------------------------------
// Redis Route Hashes
// route:platform:{telegramUserId} or route:byob:{botUsername}
// ----------------------------------------------------------------------------

export interface RedisRouteHash {
  memberId: string;
  telegramUserId: string;
  botType: BotType;
  botUsername: string;
  openclawEndpoint: string;
  openclawWebhookSecret: string;
  webhookSecret: string;
  plan: MemberPlan;
  instanceId: string;
  provider: InfraProvider;
  publicEndpoint: string;
}

// ----------------------------------------------------------------------------
// Gatekeeper Routing (runtime, hydrated from Redis)
// ----------------------------------------------------------------------------

export interface UserRoute {
  memberId: string;
  telegramUserId: number;
  botType: BotType;
  botUsername: string;
  openclawEndpoint: string;
  openclawWebhookSecret: string;
  webhookSecret: string;
  plan: MemberPlan;
  instanceId: string;
  provider: InfraProvider;
  publicEndpoint: string | null;
}

// ----------------------------------------------------------------------------
// Fly Machines API Types
// ----------------------------------------------------------------------------

export interface FlyMachineConfig {
  image: string;
  env: Record<string, string>;
  mounts: Array<{ volume: string; path: string }>;
  services?: Array<{
    ports: Array<{ port: number; handlers: string[] }>;
    internal_port: number;
    protocol: string;
  }>;
  processes?: Array<{
    name: string;
    entrypoint?: string[];
    cmd?: string[];
    env?: Record<string, string>;
  }>;
  checks?: Record<
    string,
    {
      type: "http" | "tcp";
      port: number;
      path?: string;
      interval: string;
      timeout: string;
      grace_period?: string;
    }
  >;
  guest: {
    cpu_kind: string;
    cpus: number;
    memory_mb: number;
  };
  auto_destroy: boolean;
  restart: { policy: string };
}

export interface FlyMachine {
  id: string;
  name: string;
  state: MachineState;
  region: string;
  instance_id: string;
  private_ip: string;
  config: FlyMachineConfig;
  created_at: string;
  updated_at: string;
}

export interface FlyVolume {
  id: string;
  name: string;
  state: string;
  size_gb: number;
  region: string;
  attached_machine_id: string | null;
  created_at: string;
}

// ----------------------------------------------------------------------------
// Provisioning Types (Phase 1 — Orchestrator-driven)
// ----------------------------------------------------------------------------

export interface ProvisionParams {
  memberId: string;
  region: string;
  displayName?: string;
  icon?: string;
}

export interface ProvisionResult {
  success: boolean;
  instanceId: string;
  machine: FlyMachine;
  volume: FlyVolume;
  gatewayToken: string;
  hooksToken: string;
  sidecarAdminToken: string;
  internalEndpoint: string;
}

// ----------------------------------------------------------------------------
// Orchestrator API Types
// ----------------------------------------------------------------------------

export interface OrchestratorProvisionRequest {
  memberId: string;
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
  restoreFromBackupId?: string;
  regionHint?: string;      // Phase 2: optional tie-break for auto-balance ("eu"|"asia"|"us")
  allowFallback?: boolean;  // Phase 2: allow fallback when preferred is full; default true
}

export interface OrchestratorProvisionResponse {
  instanceId: string;
  status: InstanceStatus;
  internalEndpoint: string;
  provider: InfraProvider;
}

export interface OrchestratorConfigPatchRequest {
  raw?: string;
  baseHash?: string;
}

export interface OrchestratorQuotaSyncRequest {
  plan: MemberPlan;
  dailyLimit: number;
  sidecarDailyLimit: number;
  trialExpiresAt: string | null;
}

export interface OrchestratorInstanceResponse {
  id: string;
  memberId: string;
  status: InstanceStatus;
  region: string;
  provider: InfraProvider;
  flyMachineId: string | null;
  imageVersion: string;
  createdAt: string;
  lastHealthAt: string | null;
  zeaburServiceId: string | null;
}

export interface OrchestratorHealthResponse {
  instances: Array<{
    id: string;
    memberId: string;
    status: InstanceStatus;
    machineState: MachineState | null;
    healthy: boolean;
    lastHealthAt: string | null;
    /**
     * Whether the OpenClaw gateway process is running inside the container.
     * This is a distinct axis from `healthy`/`machineState` (which only reflect
     * the container/machine lifecycle): the machine can be running while the
     * gateway process is down. `null` when the gateway was not probed (machine
     * not running) or the probe could not be reached.
     */
    gatewayRunning?: boolean | null;
    /** Present when the last keyring re-seed attempt failed (Track B hardening). */
    byokDegraded?: boolean;
  }>;
}

// ----------------------------------------------------------------------------
// Portal API Types
// ----------------------------------------------------------------------------

export interface PortalAuthMeResponse {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  plan: MemberPlan;
  status: MemberStatus;
  telegramUserId: number | null;
  telegramBotType: BotType;
  createdAt: string;
  /** Required, not optional (D8) — a missing/undefined value reads as "waitlist off" and fails the gate open. */
  waitlistEnabled: boolean;
  waitlistStatus: PortalWaitlistStatus;
}

export interface PortalWaitlistApplyResponse {
  status: WaitlistStatus;
  appliedAt: string;
}

export interface PortalMemberUpdateRequest {
  displayName?: string;
  telegramUserId?: number | null;
}

export interface LlmCredentialUpsertRequest {
  provider: string;
  /** Set to null to delete the credential for this provider. */
  apiKey: string | null;
  baseUrl?: string;
  openrouterReferer?: string;
  openrouterTitle?: string;
}

export interface PortalMemberConfigUpdateRequest {
  llmProvider?: string;
  llmAuthMode?: string;
  llmModel?: string;
  /** @deprecated Use llmCredentials instead. */
  llmApiKey?: string | null;
  /** Upsert or delete a BYOK credential for a specific provider. */
  llmCredentials?: LlmCredentialUpsertRequest;
  googleOAuthToken?: string | null;
  timezone?: string;
  preferredLanguage?: string;
}

export interface PortalMemberConfigResponse {
  memberId: string;
  llmProvider: string;
  llmAuthMode: string;
  llmModel: string;
  llmApiKeyStatus: "set" | "not_set";
  googleOAuthStatus: "connected" | "disconnected";
  codexOAuthStatus?: "connected" | "pending" | "disconnected";
  timezone: string;
  preferredLanguage: string;
  /** Per-provider BYOK credential status. Present on all responses after migration 00014. */
  llmByokProviders?: LlmByokProviderStatus[];
}

export interface PortalCheckoutRequest {
  plan: "plus" | "pro";
  provider?: "paddle" | "newebpay";
}

export interface PortalCheckoutResponse {
  provider: "paddle" | "newebpay";
  checkoutUrl?: string;
  transactionId?: string;
}

export interface PortalSubscriptionResponse {
  plan: MemberPlan;
  provider: "paddle" | "newebpay" | null;
  paddleSubscriptionId: string | null;
  status: "active" | "cancelled" | "past_due" | "none";
  currentPeriodEnd?: string;
}

export type PaddleWebhookEventType =
  | "subscription.activated"
  | "subscription.updated"
  | "subscription.canceled"
  | "transaction.completed";

export interface PortalInstanceCreateRequest {
  region?: string;
  provider?: InfraProvider;
  spec?: ProviderSpec;
  restoreFromBackupId?: string;
}

export interface PortalInstanceResponse {
  id: string;
  status: InstanceStatus;
  region: string;
  provider: InfraProvider;
  createdAt: string;
}

export interface PortalBackupResponse {
  id: string;
  status: BackupStatus;
  label: string | null;
  sizeBytes: number | null;
  openclawVersion: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface PortalBackupListResponse {
  backups: PortalBackupResponse[];
  quota: { used: number; limit: number };
}

export interface PortalBackupCreateRequest {
  label?: string;
}

export interface PortalBackupRestoreResponse {
  ok: boolean;
  message: string;
}

export type PortalRegionOptionsResponse = Record<
  InfraProvider,
  Array<{ code: string; label: string; cloud: string }>
>;

export interface PortalTelegramLinkResponse {
  deepLinkUrl: string;
  token: string;
  expiresAt: string;
}

export interface PortalTelegramStatusResponse {
  linked: boolean;
  telegramUserId: number | null;
  botType: BotType;
  botUsername: string | null;
}

export interface PortalOnboardingResumeState {
  afterCleanup: boolean;
  cleanedUpAt: string | null;
  cleanupAction: MemberOnboardingCleanupAction | null;
  cleanupReason: MemberOnboardingCleanupReason | null;
  needsWorkspaceRecreate: boolean;
  message: string | null;
}

export interface PortalByobSetupRequest {
  botToken: string;
}

export interface PortalByobSetupResponse {
  botUsername: string;
  webhookUrl: string;
  status: ByobStatus;
}

export type PortalOnboardingStatus =
  | "not_started"
  | "in_progress"
  | "completed";

export type PortalOnboardingCurrentStep =
  | "llm"
  | "telegram"
  | "workspace"
  | "done";

export interface InstanceProvisionProgress {
  stage: ProvisioningStage;
  progressPercent: number;
  statusMessage: string;
  etaSec: number | null;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
}

export interface PortalOnboardingStateResponse {
  status: PortalOnboardingStatus;
  currentStep: PortalOnboardingCurrentStep;
  member: {
    id: string;
    displayName: string | null;
  };
  llm: {
    complete: boolean;
    authMode: string;
    provider: string;
    model: string;
    apiKeyStatus: "set" | "not_set";
    codexOAuthStatus: "connected" | "pending" | "disconnected";
  };
  telegram: {
    complete: boolean;
    linked: boolean;
    telegramUserId: number | null;
    botType: BotType;
    botUsername: string | null;
    deepLink: PortalTelegramLinkResponse | null;
  };
  instance: {
    exists: boolean;
    id: string | null;
    status: InstanceStatus | null;
    region: string | null;
    provider: InfraProvider | null;
    createdAt: string | null;
    ready: boolean;
    stage: ProvisioningStage | null;
    progressPercent: number;
      etaSec: number | null;
      statusMessage: string | null;
      errorCode: string | null;
    };
  resume: PortalOnboardingResumeState;
}

// ----------------------------------------------------------------------------
// Backoffice API Types
// ----------------------------------------------------------------------------

export interface BackofficeAuthMeResponse {
  id: string;
  email: string;
  role: AdminRole;
  createdAt: string;
}

export interface BackofficeMemberListQuery {
  email?: string;
  plan?: MemberPlan;
  status?: MemberStatus;
  page?: number;
  limit?: number;
}

export interface BackofficeMemberListItem {
  id: string;
  email: string;
  displayName: string | null;
  plan: MemberPlan;
  status: MemberStatus;
  telegramUserId: number | null;
  telegramBotType: BotType;
  createdAt: string;
}

export interface BackofficeMemberListResponse {
  members: BackofficeMemberListItem[];
  total: number;
  page: number;
  limit: number;
}

export interface BackofficeMemberDetailResponse {
  member: BackofficeMemberListItem;
  config: MemberConfigSafeView | null;
  quota: QuotaRow | null;
}

export interface BackofficeMemberUpdateRequest {
  status?: MemberStatus;
  plan?: MemberPlan;
}

export interface BackofficeQuotaOverrideRequest {
  dailyLimit?: number;
  sidecarDailyLimit?: number;
  trialExpiresAt?: string | null;
}

export interface BackofficeBotBindingItem {
  id: string;
  memberId: string;
  memberEmail: string;
  botId: number;
  botUsername: string;
  webhookUrl: string;
  status: ByobStatus;
  createdAt: string;
}

export interface BackofficeDeepLinkItem {
  id: string;
  token: string;
  memberId: string;
  botType: BotType;
  botUsername: string;
  expiresAt: string;
  expired: boolean;
  createdAt: string;
}

export interface BackofficePairingRow {
  instanceId: string;
  instanceCode: string;
  instanceStatus: InstanceStatus;
  region: string;
  provider: InfraProvider;
  flyMachineId: string | null;
  imageVersion: string;
  createdAt: string;
  memberId: string;
  memberEmail: string | null;
  memberDisplayName: string | null;
  memberStatus: MemberStatus | null;
  plan: MemberPlan | null;
  telegramUserId: number | null;
  telegramBotType: BotType | null;
  botUsername: string | null;
  zeaburServiceId: string | null;
}

export interface BackofficePairingListResponse {
  rows: BackofficePairingRow[];
}

export interface BackofficeAnalyticsOverview {
  totalMembers: number;
  activeToday: number;
  activeThisMonth: number;
  planDistribution: Record<MemberPlan, number>;
  statusDistribution: Record<MemberStatus, number>;
}

export interface BackofficeWaitlistListQuery {
  status?: "pending" | "approved" | "all";
  page?: number;
  limit?: number;
}

export interface BackofficeWaitlistListItem {
  memberId: string;
  /**
   * Member columns are null when the joined `members` row is missing. The FK
   * (member_id REFERENCES members ON DELETE CASCADE) makes that unreachable
   * today; they stay nullable so a data-integrity gap surfaces as "unknown"
   * rather than as plausible-but-wrong defaults an admin might approve against.
   */
  email: string | null;
  displayName: string | null;
  plan: MemberPlan | null;
  memberStatus: MemberStatus | null;
  appliedAt: string;
  waitlistStatus: WaitlistStatus;
  approvedAt: string | null;
}

export interface BackofficeWaitlistListResponse {
  entries: BackofficeWaitlistListItem[];
  total: number;
  page: number;
  limit: number;
}

export interface BackofficeWaitlistApproveRequest {
  memberIds: string[];
}

export interface BackofficeWaitlistApproveResponse {
  results: Array<{ memberId: string; ok: boolean; error?: string }>;
}

// ----------------------------------------------------------------------------
// Health Check
// ----------------------------------------------------------------------------

export interface HealthStatus {
  status: "healthy" | "unhealthy" | "unknown";
  latencyMs?: number;
  error?: string;
}

// ----------------------------------------------------------------------------
// Quota Check Result (Gatekeeper runtime)
// ----------------------------------------------------------------------------

export interface QuotaCheckResult {
  allowed: boolean;
  remaining: number;
  plan: MemberPlan;
  trialExpired?: boolean;
  resetAt?: string;
}

// ----------------------------------------------------------------------------
// Plan Quota Defaults
// ----------------------------------------------------------------------------

export const PLAN_QUOTAS: Record<
  MemberPlan,
  { dailyLimit: number; sidecarDailyLimit: number }
> = {
  free_trial: { dailyLimit: 8, sidecarDailyLimit: 8 },
  plus: { dailyLimit: -1, sidecarDailyLimit: -1 },
  pro: { dailyLimit: -1, sidecarDailyLimit: -1 },
} as const;

export const FREE_TRIAL_DURATION_DAYS = 7;

// ----------------------------------------------------------------------------
// Codex OAuth Device Code Flow Types
// (OpenAI custom device auth, not standard RFC 8628)
// ----------------------------------------------------------------------------

/** Stored in Redis during a pending device code authorization. */
export interface DeviceCodeSession {
  deviceAuthId: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresAt: string;
  memberId: string;
}

/** Returned to the client after initiating device code flow. */
export interface DeviceCodeStartResponse {
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

/** Returned when polling device code authorization status. */
export interface DeviceCodePollResponse {
  status: "pending" | "completed" | "expired" | "error";
  error?: string;
  /**
   * Present only when status === "completed". Indicates whether the running
   * OpenClaw instance has confirmed native Codex activation.
   * - "connected": token exchange and runtime activation both succeeded.
   * - "pending": token exchange succeeded but runtime activation is deferred
   *   (e.g. instance not running yet) or the Gateway patch has not confirmed.
   */
  codexOAuthStatus?: "pending" | "connected";
}

// ----------------------------------------------------------------------------
// Skills Portal Types (Phase 1a — Content Install)
// ----------------------------------------------------------------------------

export interface SkillContentInstallRequest {
  slug: string;
}

export interface SkillContentInstallResponse {
  ok: boolean;
  message: string;
  method: "cli_install";
}

// ----------------------------------------------------------------------------
// Skills Portal Types (Phase 1b — Remove / Status / Update / Dep-Install)
// ----------------------------------------------------------------------------

export interface SkillContentRemoveRequest {
  slug: string;
}

export interface SkillContentRemoveResponse {
  ok: boolean;
  message: string;
}

export interface SkillStatusEntry {
  name: string;
  description: string;
  eligible: boolean;
  enabled: boolean | null;
  source: string;
  missing?: {
    bins?: string[];
    env?: string[];
    config?: string[];
  };
  install?: {
    id: string;
    label: string;
    kind: string;
  }[];
}

export interface SkillStatusResponse {
  workspaceDir: string;
  skills: SkillStatusEntry[];
}

export interface SkillUpdateRequest {
  skillKey: string;
  enabled?: boolean;
  apiKey?: string;
  env?: Record<string, string>;
}

export interface SkillUpdateResponse {
  ok: boolean;
  skillKey: string;
}

export interface SkillDepInstallRequest {
  name: string;
  installId: string;
  timeoutMs?: number;
}

export interface SkillDepInstallResponse {
  ok: boolean;
  message: string;
  method: "gateway_rpc" | "fallback_parser";
  warnings?: string[];
  fallbackDetail?: {
    source: "metadata" | "installation_section";
    parsedCommands: string[];
    warnings: string[];
    executionResults: { cmd: string; status: "ok" | "fail"; error?: string }[];
  };
}

export type SkillInstallAction =
  | "content_install"
  | "content_remove"
  | "dep_install"
  | "setup"
  | "gog_setup_started"
  | "gog_binary_installed"
  | "gog_binary_install_skipped"
  | "gog_binary_install_failed"
  | "gog_oauth_started"
  | "gog_oauth_completed"
  | "gog_oauth_expired"
  | "gog_auth_check_failed"
  | "gog_skill_enabled"
  | "gog_skill_disabled"
  | "gog_disconnected"
  | "gog_needs_image_upgrade";
export type SkillInstallMethod =
  | "cli_install"
  | "gateway_rpc"
  | "fallback_parser"
  | "bird_cookies"
  | "gog_setup";

export interface SkillInstallLogEntry {
  memberId: string;
  instanceId: string;
  slug: string;
  skillKey?: string;
  action: SkillInstallAction;
  method: SkillInstallMethod;
  fallbackDetail?: SkillDepInstallResponse["fallbackDetail"];
  status: "success" | "failed";
  message?: string;
  errorCode?: string;
}

// ---------------------------------------------------------------------------
// Backup & Restore (Sidecar ↔ Orchestrator)
// ---------------------------------------------------------------------------

export interface SidecarBackupRequest {
  uploadUrl: string;
  backupId: string;
}

export interface SidecarBackupResponse {
  ok: boolean;
  sizeBytes: number;
  checksumSha256: string;
  fileCount: number;
  durationMs: number;
}

export interface SidecarRestoreRequest {
  downloadUrl: string;
  backupId: string;
  expectedChecksum?: string;
}

export interface SidecarRestoreResponse {
  ok: boolean;
  restoredAt: string;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Workspace Files
// ---------------------------------------------------------------------------

export type WorkspaceFileCategory = "core" | "tools" | "memory" | "skill" | "boot";

export interface WorkspaceFileInfo {
  name: string;
  path: string;
  category: WorkspaceFileCategory;
  sizeBytes: number;
  modifiedAt: string;
  needsReload: boolean;
}

export interface WorkspaceFileListResponse {
  files: WorkspaceFileInfo[];
  workspaceDir: string;
}

export interface WorkspaceFileContentResponse {
  name: string;
  content: string | null;
  sizeBytes: number;
  modifiedAt: string;
  tooLarge: boolean;
  needsReload: boolean;
}

export interface WorkspaceFileWriteResponse {
  ok: boolean;
  needsReload: boolean;
}

export interface WorkspaceGatewayRestartResponse {
  ok: boolean;
  method: string;
}

// ---------------------------------------------------------------------------
// OpenClaw Config (openclaw.json) CRUD + Gateway Status
// ---------------------------------------------------------------------------

export interface OpenclawConfigContentResponse {
  content: string | null;
  sizeBytes: number;
  modifiedAt: string;
  tooLarge: boolean;
  configHash?: string;
  redactedPaths?: string[];
  redactionPlaceholder?: string;
}

export interface OpenclawConfigWriteResponse {
  ok: boolean;
  configHash?: string;
}

export interface GatewayStatusResponse {
  running: boolean;
  pids: number[];
}

// ---------------------------------------------------------------------------
// Bird Skill Setup (Portal ↔ Orchestrator ↔ Sidecar)
// ---------------------------------------------------------------------------

export interface BirdSkillSetupRequest {
  slug: "bird";
  enabled?: boolean;
  authMode: "cookies";
  authToken: string;
  ct0: string;
  timeoutMs?: number;
}

export interface BirdSkillSetupResponse {
  ok: boolean;
  installedSkill: boolean;
  installedDependency: boolean;
  enabled: boolean;
  verification: {
    command: string;
    ok: boolean;
    message: string;
  };
}

// ---------------------------------------------------------------------------
// Member Skill Connections (cached connection status for stopped instances)
// Matches table: member_skill_connections (migration 00013)
// ---------------------------------------------------------------------------

export type MemberSkillConnectionStatus =
  | "pending_oauth"
  | "connected"
  | "failed"
  | "disconnected";

/** Allowed auth modes for member_skill_connections — service_account is out of scope. */
export type MemberSkillConnectionAuthMode = "oauth" | "temporary_access_token";

export interface MemberSkillConnectionRow {
  id: string;
  member_id: string;
  instance_id: string;
  skill_key: string;
  auth_mode: MemberSkillConnectionAuthMode;
  account_email: string;
  status: MemberSkillConnectionStatus;
  temporary: boolean;
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Gog Skill Setup (Portal ↔ Orchestrator ↔ Sidecar)
// ---------------------------------------------------------------------------

// Gog skill: "temporary_access_token" is rejected at the accepted-input boundary (D9).
// Response/connection-facing unions stay permissive so legacy persisted rows never lie on the wire.
// "service_account" remains out of scope.
export type GogAuthMode = "oauth";

export type GogService = "gmail" | "calendar" | "drive" | "contacts" | "docs" | "sheets";

export interface GogSetupRequest {
  accountEmail: string;
  authMode: GogAuthMode;
  services: GogService[];
  oauthClientJson?: unknown;
  serviceAccountJson?: unknown;
  temporaryAccessToken?: string;
}

export interface GogSidecarEvent {
  action: SkillInstallAction;
  status: "success" | "failed";
  message?: string;
  errorCode?: string;
}

export interface GogSetupResponse {
  ok: boolean;
  status: "pending_oauth" | "connected" | "failed" | "needs_image_upgrade";
  accountEmail?: string;
  // Permissive union (D13/Option B): legacy persisted rows may carry temporary_access_token on the wire.
  // Only the accepted-input GogAuthMode (request layer) is narrowed to "oauth".
  authMode: GogAuthMode | "temporary_access_token";
  message?: string;
  authorizationUrl?: string;
  expiresAt?: string;
  events: GogSidecarEvent[];
}

export interface GogStatusResponse {
  installed: boolean;
  connected: boolean;
  accountEmail?: string;
  // Permissive union (D13/Option B): legacy persisted rows may carry temporary_access_token on the wire.
  authMode?: GogAuthMode | "temporary_access_token";
  temporary?: boolean;
  lastVerifiedAt?: string;
  missing?: {
    bins?: string[];
    credentials?: string[];
    config?: string[];
  };
}

export interface GogOauthStartRequest {
  accountEmail: string;
}

export interface GogOauthStartResponse {
  ok: boolean;
  authorizationUrl: string;
  expiresAt: string;
  events: GogSidecarEvent[];
}

export interface GogOauthCompleteRequest {
  accountEmail: string;
  redirectUrl: string;
}

export interface GogOauthCompleteResponse {
  ok: boolean;
  status: "connected" | "failed";
  message?: string;
  events: GogSidecarEvent[];
}

export interface GogDisconnectRequest {
  accountEmail: string;
}

export interface GogDisconnectResponse {
  ok: boolean;
  status: "disconnected";
  events: GogSidecarEvent[];
}

// ---------------------------------------------------------------------------
// Mobile App Pairing (Portal ↔ Orchestrator ↔ Sidecar ↔ Gateway) — MAB-0001
//
// Binds the official OpenClaw mobile App to a member's own instance gateway
// via a QR / setup-code. UNRELATED to BackofficePairing* above (admin
// member<->Telegram-bot mapping, types.ts:973-995) — never reuse those types
// or handlers for mobile pairing (DEC-5).
// ---------------------------------------------------------------------------

/**
 * Member-visible mobile device identity. The `clientMode === "cli"` sidecar
 * management identity is filtered out before this ever reaches a response —
 * it must never appear here (see revoke guardrail below).
 */
export interface PairingDevice {
  id: string;
  label?: string;
  connectedAt?: string;
}

/** Machine-readable domain error codes that survive the exec relay end to end (never raw messages). */
export type PairingErrorCode =
  | "setup_code_unsupported"
  | "cli_device_protected"
  | "revoke_scope_missing"
  | "pairing_failed"
  | "instance_not_running"
  | "public_endpoint_missing";

// --- Portal contracts (member-facing; token-free) ---------------------------

export interface PortalPairingCreateRequest {
  instanceId: string;
}

export interface PortalPairingCreateResponse {
  instanceId: string;
  setupCode: string;
  /** DEC-1: gateway-hardcoded 10-min bootstrapToken TTL, mirrored here for UI display/countdown only. */
  expiresAt: string;
  baselineNodeIds: string[];
}

export interface PortalPairingStatusRequest {
  instanceId: string;
  expiresAt: string;
  baselineNodeIds: string[];
}

/** DEC-6: TTL-only — no one-time-use/`consumed` terminal state. */
export type PortalPairingStatus = "waiting" | "connected" | "expired";

export interface PortalPairingStatusResponse {
  status: PortalPairingStatus;
}

export interface PortalPairingDeviceListResponse {
  devices: PairingDevice[];
}

export interface PortalPairingDeviceRevokeRequest {
  instanceId: string;
  deviceId: string;
}

// --- Orchestrator relay contracts (internal; token-free) ---------------------
// None of these may ever carry `gateway_token` or `sidecar_admin_token`.

export interface OrchestratorPairingSetupCodeResponse {
  setupCode: string;
  expiresAt: string;
  baselineNodeIds: string[];
}

export interface OrchestratorPairingDeviceListResponse {
  devices: PairingDevice[];
}

export interface OrchestratorPairingDeviceRevokeRequest {
  deviceId: string;
}

export interface OrchestratorPairingDeviceRevokeResponse {
  ok: boolean;
}
