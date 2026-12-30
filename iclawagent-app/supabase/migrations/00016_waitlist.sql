-- Migration: Waitlist / whitelist mechanism
-- Adds waitlist_entries as the single source of truth for "may this member
-- create an instance" while the WAITLIST_ENABLED flag is on.
--
-- `status` is TEXT + CHECK (no PG enum) — every table added after 00008 uses
-- this convention (D1). This keeps a future `rejected` value a re-runnable
-- drop/recreate CHECK instead of an irreversible ALTER TYPE ... ADD VALUE.
--
-- RLS is enabled with ZERO policies (deny-all for anon/authenticated). No
-- direct-client consumer exists — both portal-api and backoffice-api use the
-- service-role client, which bypasses RLS. Precedent is backoffice_audit_logs
-- (00015_audit_logs.sql:194), NOT portal_audit_logs (00015:91-95), which
-- deliberately has a member-scoped SELECT policy for a Phase-3 read UI with
-- no analogue here. This supersedes requirement §9.3 ("會員僅能 SELECT 自己的列")
-- (D2).
--
-- Idempotent: safe to re-run (CREATE ... IF NOT EXISTS, DROP ... IF EXISTS
-- before CREATE), wrapped in a transaction per project migration rules.

BEGIN;

CREATE TABLE IF NOT EXISTS waitlist_entries (
  member_id   UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved')),
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_entries_status_applied
  ON waitlist_entries(status, applied_at DESC);

DROP TRIGGER IF EXISTS trg_waitlist_entries_updated_at ON waitlist_entries;
CREATE TRIGGER trg_waitlist_entries_updated_at
  BEFORE UPDATE ON waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Deny-all for anon/authenticated: RLS enabled with NO policies at all.
-- All access is service-role (portal-api / backoffice-api), which bypasses RLS.
-- Precedent: backoffice_audit_logs (00015_audit_logs.sql:194).
-- NOT the portal_audit_logs shape (00015:91-95), which deliberately adds a
-- member-scoped SELECT policy for a Phase-3 read UI that has no analogue here.
-- This supersedes requirement §9.3 — see D2.
ALTER TABLE waitlist_entries ENABLE ROW LEVEL SECURITY;

COMMIT;
