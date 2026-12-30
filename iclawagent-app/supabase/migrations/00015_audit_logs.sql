-- Migration: Audit log foundation (Phase 1 + Phase 2)
-- Adds portal_audit_logs and backoffice_audit_logs as two separated,
-- append-only, service-role-only-write tables. See:
--   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md
--   iclawagent-spec/adr/ADR-0002-audit-log-architecture.md
--
-- `action` is TEXT (no PG enum) — new actions ship via the shared TypeScript
-- registry (packages/shared/src/audit.ts), not a schema migration (ADR-0002
-- Decision 2). Forensic FKs are ON DELETE SET NULL with NOT NULL immutable
-- snapshot columns on the portal side so rows survive member deletion even
-- though member_llm_credentials itself cascades (ADR-0002 Decision 4).
--
-- Idempotent: safe to re-run (CREATE ... IF NOT EXISTS, DROP ... IF EXISTS
-- before CREATE, drop-then-create CHECK constraints), wrapped in a transaction
-- per project migration rules.

BEGIN;

-- ============================================================================
-- portal_audit_logs
-- ============================================================================

CREATE TABLE IF NOT EXISTS portal_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  request_id TEXT,
  session_id TEXT,

  actor_type TEXT NOT NULL DEFAULT 'member',
  actor_member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  actor_email TEXT,

  -- Forensic survival: member_id_snapshot is NOT NULL and immutable even
  -- though actor_member_id/member_id are nullable FKs (ON DELETE SET NULL).
  member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  member_id_snapshot UUID NOT NULL,
  member_email_snapshot TEXT,

  action TEXT NOT NULL,
  category TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'success',

  target_type TEXT NOT NULL,
  target_id TEXT,
  target JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'portal-api',

  -- D13: column kept for future trusted-proxy normalization, but Phase 1
  -- always stores NULL — never a spoofable x-forwarded-for value.
  ip_address INET,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_portal_audit_member_time
  ON portal_audit_logs(member_id_snapshot, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_portal_audit_actor_time
  ON portal_audit_logs(actor_member_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_portal_audit_action_time
  ON portal_audit_logs(action, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_portal_audit_target
  ON portal_audit_logs(target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_portal_audit_request_id
  ON portal_audit_logs(request_id);

CREATE INDEX IF NOT EXISTS idx_portal_audit_metadata_gin
  ON portal_audit_logs USING GIN (metadata);

ALTER TABLE portal_audit_logs DROP CONSTRAINT IF EXISTS portal_audit_logs_actor_type_check;
ALTER TABLE portal_audit_logs ADD CONSTRAINT portal_audit_logs_actor_type_check
  CHECK (actor_type IN ('member', 'payment_provider', 'system'));

ALTER TABLE portal_audit_logs DROP CONSTRAINT IF EXISTS portal_audit_logs_outcome_check;
ALTER TABLE portal_audit_logs ADD CONSTRAINT portal_audit_logs_outcome_check
  CHECK (outcome IN ('success', 'failure', 'denied', 'partial'));

-- Per-member isolation: same RLS model as member_configs/member_llm_credentials.
-- Members may read their own audit rows (Phase 3 "Account activity" UI) via
-- member_id_snapshot = auth.uid(). Service-role writers (portal-api) bypass
-- RLS by design, so no INSERT/UPDATE/DELETE policy is defined — browser
-- inserts are denied by omission.
ALTER TABLE portal_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS portal_audit_select_own ON portal_audit_logs;
CREATE POLICY portal_audit_select_own ON portal_audit_logs
  FOR SELECT USING (member_id_snapshot = auth.uid());

-- ============================================================================
-- backoffice_audit_logs
-- ============================================================================

CREATE TABLE IF NOT EXISTS backoffice_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  request_id TEXT,
  session_id TEXT,

  actor_type TEXT NOT NULL DEFAULT 'admin',

  -- D6 (resolves former Q1): SET NULL, NOT RESTRICT — users -> auth.users is
  -- ON DELETE CASCADE (00001), so a RESTRICT audit FK would wedge admin-account
  -- deletion. actor_user_id_snapshot is the immutable forensic identifier and
  -- is intentionally nullable at the column level (it is not populated for
  -- actor_type='supabase_user'/'system' rows) but required by CHECK below for
  -- actor_type='admin', so a later ON DELETE SET NULL on actor_user_id can
  -- never violate the actor-consistency CHECK.
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_user_id_snapshot UUID,
  actor_supabase_user_id UUID,
  actor_email TEXT,
  actor_role TEXT,

  target_member_id UUID REFERENCES members(id) ON DELETE SET NULL,

  action TEXT NOT NULL,
  category TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'success',

  target_type TEXT NOT NULL,
  target_id TEXT,
  target JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'backoffice-api',

  -- D13: same as portal_audit_logs — always NULL in Phase 1.
  ip_address INET,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_actor_time
  ON backoffice_audit_logs(actor_user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_supabase_actor_time
  ON backoffice_audit_logs(actor_supabase_user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_member_time
  ON backoffice_audit_logs(target_member_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_action_time
  ON backoffice_audit_logs(action, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_target
  ON backoffice_audit_logs(target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_request_id
  ON backoffice_audit_logs(request_id);

CREATE INDEX IF NOT EXISTS idx_backoffice_audit_metadata_gin
  ON backoffice_audit_logs USING GIN (metadata);

ALTER TABLE backoffice_audit_logs DROP CONSTRAINT IF EXISTS backoffice_audit_logs_actor_type_check;
ALTER TABLE backoffice_audit_logs ADD CONSTRAINT backoffice_audit_logs_actor_type_check
  CHECK (actor_type IN ('admin', 'supabase_user', 'system'));

ALTER TABLE backoffice_audit_logs DROP CONSTRAINT IF EXISTS backoffice_audit_logs_outcome_check;
ALTER TABLE backoffice_audit_logs ADD CONSTRAINT backoffice_audit_logs_outcome_check
  CHECK (outcome IN ('success', 'failure', 'denied', 'partial'));

-- Actor-consistency CHECK constraints (design §7.2 / ADR-0002 Decision 4),
-- written against the immutable snapshot column, not the nullable FK.
ALTER TABLE backoffice_audit_logs DROP CONSTRAINT IF EXISTS backoffice_audit_logs_admin_actor_check;
ALTER TABLE backoffice_audit_logs ADD CONSTRAINT backoffice_audit_logs_admin_actor_check
  CHECK (actor_type <> 'admin' OR actor_user_id_snapshot IS NOT NULL);

ALTER TABLE backoffice_audit_logs DROP CONSTRAINT IF EXISTS backoffice_audit_logs_supabase_user_actor_check;
ALTER TABLE backoffice_audit_logs ADD CONSTRAINT backoffice_audit_logs_supabase_user_actor_check
  CHECK (
    actor_type <> 'supabase_user'
    OR (
      actor_supabase_user_id IS NOT NULL
      AND actor_user_id IS NULL
      AND actor_user_id_snapshot IS NULL
    )
  );

-- No public/browser reads yet (Phase 3 read APIs are out of scope). Enable
-- RLS with no policies at all: service-role writers/readers bypass RLS by
-- design; every other role is denied both read and write until a Backoffice
-- API read endpoint + policy is deliberately designed.
ALTER TABLE backoffice_audit_logs ENABLE ROW LEVEL SECURITY;

COMMIT;
