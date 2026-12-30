-- Drop view first (depends on the column we're dropping)
DROP VIEW IF EXISTS member_configs_safe;

-- Drop the platform-managed OpenAI OAuth column (tokens now live on instance)
ALTER TABLE member_configs DROP COLUMN IF EXISTS openai_oauth_refresh_token_enc;
CREATE VIEW member_configs_safe AS
SELECT
  member_id,
  llm_provider,
  llm_auth_mode,
  llm_model,
  CASE WHEN llm_api_key_enc IS NOT NULL THEN '***' ELSE NULL END AS llm_api_key_status,
  CASE WHEN google_oauth_token_enc IS NOT NULL THEN 'connected' ELSE 'disconnected' END AS google_status,
  timezone,
  preferred_language,
  created_at,
  updated_at
FROM member_configs;
