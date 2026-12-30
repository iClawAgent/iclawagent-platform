-- member_skill_connections: caches per-member gog (and future skill) connection
-- status so Portal can display status when the instance is not running.
-- Tokens and OAuth secrets are NEVER stored here — those stay in sidecar filesystem.

CREATE TABLE member_skill_connections (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id        UUID        NOT NULL REFERENCES members(id),
  instance_id      TEXT        NOT NULL,
  skill_key        TEXT        NOT NULL,
  auth_mode        TEXT        NOT NULL
                               CHECK (auth_mode IN ('oauth', 'temporary_access_token')),
  account_email    TEXT        NOT NULL,
  status           TEXT        NOT NULL
                               CHECK (status IN ('pending_oauth', 'connected', 'failed', 'disconnected')),
  temporary        BOOLEAN     NOT NULL DEFAULT false,
  last_verified_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (member_id, instance_id, skill_key, account_email)
);

CREATE INDEX idx_member_skill_connections_member ON member_skill_connections(member_id);
CREATE INDEX idx_member_skill_connections_instance ON member_skill_connections(instance_id);

-- RLS: members may read only their own rows; Portal API writes via service role.
ALTER TABLE member_skill_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY "member_skill_connections_member_select"
  ON member_skill_connections
  FOR SELECT
  USING (auth.uid() = member_id);

-- Portal API (service role) handles all writes — no member INSERT/UPDATE/DELETE policy needed.
