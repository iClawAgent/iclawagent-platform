-- Migration: multi-provider BYOK keyring
-- Adds member_llm_credentials table and drops the legacy single-key column.
-- System is pre-launch with no production BYOK rows (only a Codex OAuth test
-- account), so the column drop is safe with no backfill.

CREATE TABLE IF NOT EXISTS member_llm_credentials (
  member_id          UUID        NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider           TEXT        NOT NULL,          -- "openai" | "anthropic" | "openrouter" | …
  api_key_enc        TEXT        NOT NULL,          -- encrypt(plain, memberId)
  base_url           TEXT,                          -- nullable override; defaults to LLM_PROVIDERS[provider].baseUrl
  -- OpenRouter free-tier attribution headers; nullable per-credential overrides.
  -- Orchestrator attribution precedence: columns → OPENROUTER_HTTP_REFERER/OPENROUTER_TITLE env → platform default.
  -- NEVER falls back to member display_name (privacy boundary).
  openrouter_referer TEXT,
  openrouter_title   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, provider)
);

CREATE INDEX IF NOT EXISTS member_llm_credentials_member_id_idx ON member_llm_credentials(member_id);

-- Per-member isolation: same RLS model as member_configs and other member-owned
-- tables. Members may only read their own credential rows via the Supabase JWT
-- (auth.uid() = members.id). Service-role writers (portal-api, orchestrator)
-- bypass RLS by design, so no INSERT/UPDATE/DELETE policy is needed.
ALTER TABLE member_llm_credentials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS member_llm_credentials_select_own ON member_llm_credentials;
CREATE POLICY member_llm_credentials_select_own ON member_llm_credentials
  FOR SELECT USING (member_id = auth.uid());

-- member_configs_safe view references llm_api_key_enc in its CASE expression,
-- so it must be dropped before the column can be removed.
DROP VIEW IF EXISTS member_configs_safe;

-- Drop the legacy single-provider key column.
-- member_configs.llm_provider remains as the *active* provider pointer.
ALTER TABLE member_configs DROP COLUMN IF EXISTS llm_api_key_enc;

-- Recreate the view without the dropped column.
CREATE OR REPLACE VIEW member_configs_safe AS
SELECT
  member_id,
  llm_provider,
  llm_auth_mode,
  llm_model,
  CASE WHEN google_oauth_token_enc IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS google_status,
  timezone,
  preferred_language,
  created_at,
  updated_at
FROM member_configs;
