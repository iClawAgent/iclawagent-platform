-- Migration: member_backups table for backup & restore feature
-- Depends on: 00001_initial_schema.sql (members, instances tables)

-- 1. Backup status enum
CREATE TYPE backup_status AS ENUM ('creating', 'completed', 'failed', 'deleting');

-- 2. member_backups table
CREATE TABLE member_backups (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    instance_id     UUID REFERENCES instances(id) ON DELETE SET NULL,
    status          backup_status NOT NULL DEFAULT 'creating',
    label           TEXT,
    storage_key     TEXT NOT NULL,
    size_bytes      BIGINT,
    checksum_sha256 TEXT,
    file_count      INTEGER,
    openclaw_version TEXT,
    error_message   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ
);

-- 3. Indexes
CREATE INDEX idx_member_backups_member ON member_backups(member_id);
CREATE INDEX idx_member_backups_status ON member_backups(member_id, status);

-- 4. Extend instances table
ALTER TABLE instances
    ADD COLUMN last_restored_at  TIMESTAMPTZ,
    ADD COLUMN last_backup_id    UUID REFERENCES member_backups(id) ON DELETE SET NULL;

-- 5. Row Level Security
ALTER TABLE member_backups ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_backups_select ON member_backups
    FOR SELECT USING (member_id = auth.uid());

CREATE POLICY member_backups_insert ON member_backups
    FOR INSERT WITH CHECK (member_id = auth.uid());

CREATE POLICY member_backups_delete ON member_backups
    FOR DELETE USING (member_id = auth.uid());

-- Service role (Orchestrator) bypasses RLS via service_role key
