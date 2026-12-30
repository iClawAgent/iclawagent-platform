-- ============================================================================
-- iClawAgent Phase 1 — Initial Schema
-- ============================================================================
-- Tables: members, member_configs, member_telegram_bots, quotas,
--         instances, telegram_link_tokens, users (backoffice)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Custom ENUM types
-- ----------------------------------------------------------------------------

CREATE TYPE member_plan AS ENUM ('free_trial', 'plus', 'pro');
CREATE TYPE member_status AS ENUM ('active', 'disabled');
CREATE TYPE instance_status AS ENUM ('provisioning', 'running', 'stopped', 'error', 'destroyed');
CREATE TYPE bot_type AS ENUM ('platform', 'byob');
CREATE TYPE byob_status AS ENUM ('active', 'disconnected', 'token_invalid');
CREATE TYPE admin_role AS ENUM ('admin');

-- ----------------------------------------------------------------------------
-- Portal Domain: members
-- id = auth.users.id (Supabase Auth UUID)
-- ----------------------------------------------------------------------------

CREATE TABLE members (
  id                       UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email                    TEXT NOT NULL,
  display_name             TEXT,
  plan                     member_plan NOT NULL DEFAULT 'free_trial',
  status                   member_status NOT NULL DEFAULT 'active',
  paddle_customer_id       TEXT UNIQUE,
  paddle_subscription_id   TEXT UNIQUE,
  newebpay_merchant_order_no TEXT UNIQUE,
  telegram_user_id         BIGINT UNIQUE,
  telegram_bot_type        bot_type NOT NULL DEFAULT 'platform',
  subscription_updated_at  TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_members_email ON members(email);
CREATE INDEX idx_members_plan ON members(plan);
CREATE INDEX idx_members_status ON members(status);
CREATE INDEX idx_members_telegram_user_id ON members(telegram_user_id);

-- ----------------------------------------------------------------------------
-- Portal Domain: member_configs
-- One-to-one with members; stores LLM settings and encrypted credentials.
-- ----------------------------------------------------------------------------

CREATE TABLE member_configs (
  member_id                    UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  llm_provider                 TEXT NOT NULL DEFAULT 'openai',
  llm_auth_mode                TEXT NOT NULL DEFAULT 'system',
  llm_model                    TEXT NOT NULL DEFAULT 'gpt-4.1-nano',
  llm_api_key_enc              TEXT,
  google_oauth_token_enc       TEXT,
  openai_oauth_refresh_token_enc TEXT,
  timezone                     TEXT NOT NULL DEFAULT 'Asia/Taipei',
  preferred_language           TEXT NOT NULL DEFAULT 'zh-TW',
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- Portal Domain: member_telegram_bots (BYOB)
-- Each member may have at most one BYOB bot.
-- ----------------------------------------------------------------------------

CREATE TABLE member_telegram_bots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  bot_id          BIGINT NOT NULL,
  bot_username    TEXT NOT NULL,
  bot_token_enc   TEXT NOT NULL,
  webhook_secret  TEXT NOT NULL,
  webhook_url     TEXT NOT NULL,
  status          byob_status NOT NULL DEFAULT 'active',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_member_telegram_bots_member UNIQUE (member_id),
  CONSTRAINT uq_member_telegram_bots_bot    UNIQUE (bot_id)
);

CREATE INDEX idx_member_telegram_bots_username ON member_telegram_bots(bot_username);

-- ----------------------------------------------------------------------------
-- Portal Domain: quotas
-- Per-member quota tracking; daily_used reset by cron or Lua script.
-- Sidecar fields track the second-layer LLM proxy quota.
-- ----------------------------------------------------------------------------

CREATE TABLE quotas (
  member_id           UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  daily_limit         INTEGER NOT NULL DEFAULT 8,
  daily_used          INTEGER NOT NULL DEFAULT 0,
  sidecar_daily_limit INTEGER NOT NULL DEFAULT 8,
  sidecar_daily_used  INTEGER NOT NULL DEFAULT 0,
  trial_expires_at    TIMESTAMPTZ,
  reset_at            TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '1 day'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- Shared Domain: instances
-- One OpenClaw machine per member (Phase 1).
-- Tokens stored here are used for 6PN internal communication only.
-- ----------------------------------------------------------------------------

CREATE TABLE instances (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id           UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  fly_machine_id      TEXT NOT NULL UNIQUE,
  fly_volume_id       TEXT NOT NULL,
  fly_app_name        TEXT NOT NULL DEFAULT 'iclaw-openclaw',
  region              TEXT NOT NULL DEFAULT 'nrt',
  status              instance_status NOT NULL DEFAULT 'provisioning',
  internal_endpoint   TEXT NOT NULL,
  gateway_token       TEXT NOT NULL,
  hooks_token         TEXT NOT NULL,
  sidecar_admin_token TEXT NOT NULL,
  image_version       TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_health_at      TIMESTAMPTZ,

  CONSTRAINT uq_instances_member UNIQUE (member_id)
);

CREATE INDEX idx_instances_status ON instances(status);
CREATE INDEX idx_instances_fly_app ON instances(fly_app_name);

-- ----------------------------------------------------------------------------
-- Portal Domain: telegram_link_tokens (Deep Link binding)
-- One-time tokens for Portal ↔ Telegram account binding.
-- TTL enforced by expires_at; consumed tokens are deleted immediately.
-- ----------------------------------------------------------------------------

CREATE TABLE telegram_link_tokens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token         TEXT NOT NULL UNIQUE,
  member_id     UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  bot_type      bot_type NOT NULL,
  bot_username  TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_link_tokens_token ON telegram_link_tokens(token);
CREATE INDEX idx_link_tokens_member ON telegram_link_tokens(member_id);

-- ----------------------------------------------------------------------------
-- Backoffice Domain: users (admin accounts)
-- Separate from members; bootstrapped via SQL seed.
-- id = auth.users.id (same Supabase Auth project, different table).
-- ----------------------------------------------------------------------------

CREATE TABLE users (
  id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  role        admin_role NOT NULL DEFAULT 'admin',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- updated_at auto-trigger
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_members_updated_at
  BEFORE UPDATE ON members
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_member_configs_updated_at
  BEFORE UPDATE ON member_configs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_member_telegram_bots_updated_at
  BEFORE UPDATE ON member_telegram_bots
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_quotas_updated_at
  BEFORE UPDATE ON quotas
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================================
-- Row Level Security (RLS) Policies
-- ============================================================================
-- Design principle:
--   • Authenticated users (member JWT) use anon/authenticated role → RLS enforced
--   • Service-role operations (webhooks, orchestrator, admin bootstrap) bypass RLS
--   • auth.uid() returns the UUID from Supabase Auth JWT, which equals members.id
-- ============================================================================

-- ---------- members ----------

ALTER TABLE members ENABLE ROW LEVEL SECURITY;

CREATE POLICY members_select_own ON members
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY members_update_own ON members
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- ---------- member_configs ----------

ALTER TABLE member_configs ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_configs_select_own ON member_configs
  FOR SELECT USING (member_id = auth.uid());

CREATE POLICY member_configs_update_own ON member_configs
  FOR UPDATE USING (member_id = auth.uid())
  WITH CHECK (member_id = auth.uid());

-- ---------- member_telegram_bots ----------

ALTER TABLE member_telegram_bots ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_telegram_bots_select_own ON member_telegram_bots
  FOR SELECT USING (member_id = auth.uid());

CREATE POLICY member_telegram_bots_insert_own ON member_telegram_bots
  FOR INSERT WITH CHECK (member_id = auth.uid());

CREATE POLICY member_telegram_bots_update_own ON member_telegram_bots
  FOR UPDATE USING (member_id = auth.uid())
  WITH CHECK (member_id = auth.uid());

CREATE POLICY member_telegram_bots_delete_own ON member_telegram_bots
  FOR DELETE USING (member_id = auth.uid());

-- ---------- quotas ----------

ALTER TABLE quotas ENABLE ROW LEVEL SECURITY;

CREATE POLICY quotas_select_own ON quotas
  FOR SELECT USING (member_id = auth.uid());

-- INSERT/UPDATE/DELETE: service_role only (Gatekeeper, Orchestrator, payment webhooks)

-- ---------- instances ----------

ALTER TABLE instances ENABLE ROW LEVEL SECURITY;

CREATE POLICY instances_select_own ON instances
  FOR SELECT USING (member_id = auth.uid());

-- INSERT/UPDATE/DELETE: service_role only (Orchestrator)

-- ---------- telegram_link_tokens ----------

ALTER TABLE telegram_link_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY link_tokens_select_own ON telegram_link_tokens
  FOR SELECT USING (member_id = auth.uid());

-- INSERT/DELETE: service_role only (Orchestrator, Gatekeeper)

-- ---------- users (backoffice) ----------

ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_select_own ON users
  FOR SELECT USING (auth.uid() = id);

-- ============================================================================
-- Sensitive field view (member_configs without encrypted values)
-- ============================================================================

CREATE VIEW member_configs_safe AS
SELECT
  member_id,
  llm_provider,
  llm_auth_mode,
  llm_model,
  CASE WHEN llm_api_key_enc IS NOT NULL THEN '***' ELSE NULL END AS llm_api_key_status,
  CASE WHEN google_oauth_token_enc IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS google_status,
  CASE WHEN openai_oauth_refresh_token_enc IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS openai_oauth_status,
  timezone,
  preferred_language,
  created_at,
  updated_at
FROM member_configs;
