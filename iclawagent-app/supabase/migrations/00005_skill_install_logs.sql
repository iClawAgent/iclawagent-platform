-- Skill install audit log — tracks all install/remove/dep-install operations
-- per member. fallback_detail stores parser execution details as JSONB.

CREATE TABLE skill_install_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID NOT NULL REFERENCES members(id),
  instance_id     TEXT NOT NULL,
  slug            TEXT NOT NULL,
  skill_key       TEXT,
  action          TEXT NOT NULL,
  method          TEXT NOT NULL,
  fallback_detail JSONB,
  status          TEXT NOT NULL,
  message         TEXT,
  error_code      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_skill_install_logs_member   ON skill_install_logs(member_id);
CREATE INDEX idx_skill_install_logs_instance ON skill_install_logs(instance_id);
CREATE INDEX idx_skill_install_logs_slug     ON skill_install_logs(slug);

-- RLS: members can read their own logs; service role bypasses
ALTER TABLE skill_install_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can read own skill logs"
  ON skill_install_logs
  FOR SELECT
  USING (member_id = auth.uid());

CREATE POLICY "Service role full access to skill logs"
  ON skill_install_logs
  FOR ALL
  USING (true)
  WITH CHECK (true);
