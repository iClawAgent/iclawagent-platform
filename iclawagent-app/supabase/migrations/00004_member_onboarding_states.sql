-- ============================================================================
-- iClawAgent Phase 1.5 — Durable Member Onboarding State
-- ============================================================================

CREATE TABLE member_onboarding_states (
  member_id              UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  status                 TEXT NOT NULL DEFAULT 'not_started',
  current_step           TEXT NOT NULL DEFAULT 'llm',
  llm_provider           TEXT,
  llm_auth_mode          TEXT,
  llm_model              TEXT,
  telegram_mode          bot_type NOT NULL DEFAULT 'platform',
  llm_completed_at       TIMESTAMPTZ,
  instance_requested_at  TIMESTAMPTZ,
  instance_ready_at      TIMESTAMPTZ,
  telegram_linked_at     TIMESTAMPTZ,
  completed_at           TIMESTAMPTZ,
  cleaned_up_at          TIMESTAMPTZ,
  cleanup_action         TEXT,
  cleanup_reason         TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_member_onboarding_status
    CHECK (status IN ('not_started', 'in_progress', 'completed', 'abandoned')),
  CONSTRAINT chk_member_onboarding_current_step
    CHECK (current_step IN ('llm', 'telegram', 'workspace', 'done')),
  CONSTRAINT chk_member_onboarding_cleanup_action
    CHECK (cleanup_action IS NULL OR cleanup_action IN ('destroyed', 'stopped')),
  CONSTRAINT chk_member_onboarding_cleanup_reason
    CHECK (
      cleanup_reason IS NULL
      OR cleanup_reason IN ('stale_provisioning', 'idle_before_telegram')
    )
);

CREATE INDEX idx_member_onboarding_states_status
  ON member_onboarding_states(status);

CREATE INDEX idx_member_onboarding_states_cleaned_up_at
  ON member_onboarding_states(cleaned_up_at);

CREATE TRIGGER trg_member_onboarding_states_updated_at
  BEFORE UPDATE ON member_onboarding_states
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE member_onboarding_states ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_onboarding_states_select_own ON member_onboarding_states
  FOR SELECT USING (member_id = auth.uid());
