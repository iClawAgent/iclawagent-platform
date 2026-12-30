-- 00009_zeabur_servers.sql
-- Phase 1 of Zeabur dynamic provisioning:
-- make the server pool a first-class, queryable piece of control-plane state.

CREATE TABLE zeabur_servers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  label            text NOT NULL,
  cloud            text NOT NULL,
  region_hint      text,
  project_id       text NOT NULL,
  environment_id   text NOT NULL,
  zeabur_server_id text,
  max_instances    integer NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active','draining','retired','provisioning')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  notes            text
);

CREATE INDEX idx_zeabur_servers_status ON zeabur_servers(status);

-- Live server load.
-- A Zeabur service slot is held by any instance row except `destroyed`.
-- Per InstanceStatus in packages/shared/src/types.ts, the live states are:
--   'provisioning' | 'running' | 'stopped' | 'error'
-- Only 'destroyed' frees the slot.
CREATE OR REPLACE VIEW zeabur_server_load AS
SELECT
  s.id,
  s.code,
  s.label,
  s.cloud,
  s.region_hint,
  s.project_id,
  s.environment_id,
  s.max_instances,
  s.status,
  COUNT(i.id) FILTER (
    WHERE i.provider = 'zeabur'
      AND i.status IN ('provisioning','running','stopped','error')
  ) AS live_instance_count,
  GREATEST(
    s.max_instances - COUNT(i.id) FILTER (
      WHERE i.provider = 'zeabur'
        AND i.status IN ('provisioning','running','stopped','error')
    ),
    0
  ) AS free_slots
FROM zeabur_servers s
LEFT JOIN instances i
  ON i.zeabur_project_id = s.project_id
 AND i.zeabur_environment_id = s.environment_id
GROUP BY s.id;

-- PL/pgSQL function for atomic placement selection.
-- Holds a lock on the zeabur_servers row, verifies status and capacity,
-- and returns the server row with free_slots count inside a transaction.
-- Raises SQLSTATE P0002 (no_data_found) if the code does not exist.
-- Raises SQLSTATE 23502 (not_null_violation) as a signal for exhaustion.
CREATE OR REPLACE FUNCTION choose_zeabur_placement(preferred_code text)
RETURNS TABLE(
  id uuid,
  code text,
  project_id text,
  environment_id text,
  status text,
  free_slots bigint
) AS $$
DECLARE
  server_id uuid;
  server_status text;
  server_project_id text;
  server_environment_id text;
  available_slots bigint;
BEGIN
  -- Acquire FOR UPDATE lock on the zeabur_servers row
  SELECT s.id, s.status, s.project_id, s.environment_id
    INTO server_id, server_status, server_project_id, server_environment_id
    FROM zeabur_servers s
    WHERE s.code = preferred_code
    FOR UPDATE;

  -- If no row found, raise P0002 (no_data_found)
  IF server_id IS NULL THEN
    RAISE SQLSTATE 'P0002' USING MESSAGE = 'Server code not found: ' || preferred_code;
  END IF;

  -- If status is not 'active', raise 23502 as exhaustion signal
  IF server_status != 'active' THEN
    RAISE SQLSTATE '23502' USING MESSAGE = 'Server not active: ' || server_status;
  END IF;

  -- Check free_slots from the view
  SELECT zsl.free_slots INTO available_slots
    FROM zeabur_server_load zsl
    WHERE zsl.id = server_id;

  -- If free_slots <= 0, raise 23502 as exhaustion signal
  IF available_slots IS NULL OR available_slots <= 0 THEN
    RAISE SQLSTATE '23502' USING MESSAGE = 'Placement pool exhausted for: ' || preferred_code;
  END IF;

  -- Success: return the server details
  RETURN QUERY
    SELECT server_id, preferred_code, server_project_id, server_environment_id, server_status, available_slots;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update the updated_at timestamp automatically
CREATE TRIGGER trg_zeabur_servers_updated_at
  BEFORE UPDATE ON zeabur_servers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- PL/pgSQL function for seeding servers during bootstrap.
-- Uses CASE logic to only update max_instances when the current DB value is 0.
-- Never overwrites operator-edited max_instances or status.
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
    label = EXCLUDED.label,
    cloud = EXCLUDED.cloud,
    project_id = EXCLUDED.project_id,
    environment_id = EXCLUDED.environment_id,
    max_instances = CASE WHEN zeabur_servers.max_instances = 0 THEN EXCLUDED.max_instances ELSE zeabur_servers.max_instances END;
END;
$$ LANGUAGE plpgsql;
