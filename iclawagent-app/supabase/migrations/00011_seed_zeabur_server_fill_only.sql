-- ============================================================================
-- Migration 00011: Improve Seed Function to Respect Operator Edits (Phase 2)
-- ============================================================================
-- Updates seed_zeabur_server RPC to only fill empty/NULL columns, never
-- overwriting operator edits made via the backoffice UI. This preserves
-- changes across orchestrator restarts.

CREATE OR REPLACE FUNCTION seed_zeabur_server(
  p_code text,
  p_label text,
  p_cloud text,
  p_project_id text,
  p_environment_id text,
  p_max_instances integer
) RETURNS void AS $$
BEGIN
  INSERT INTO zeabur_servers (code, label, cloud, project_id, environment_id, max_instances, status)
  VALUES (p_code, p_label, p_cloud, p_project_id, p_environment_id, p_max_instances, 'active')
  ON CONFLICT (code) DO UPDATE SET
    -- Only fill empty/NULL fields; never overwrite operator edits.
    label = CASE WHEN COALESCE(zeabur_servers.label, '') = '' THEN EXCLUDED.label ELSE zeabur_servers.label END,
    cloud = CASE WHEN COALESCE(zeabur_servers.cloud, '') = '' THEN EXCLUDED.cloud ELSE zeabur_servers.cloud END,
    project_id = CASE WHEN COALESCE(zeabur_servers.project_id, '') = '' THEN EXCLUDED.project_id ELSE zeabur_servers.project_id END,
    environment_id = CASE WHEN COALESCE(zeabur_servers.environment_id, '') = '' THEN EXCLUDED.environment_id ELSE zeabur_servers.environment_id END,
    max_instances = CASE WHEN zeabur_servers.max_instances = 0 THEN EXCLUDED.max_instances ELSE zeabur_servers.max_instances END;
END;
$$ LANGUAGE plpgsql;
