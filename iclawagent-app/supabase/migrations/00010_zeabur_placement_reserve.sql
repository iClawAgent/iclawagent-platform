-- ============================================================================
-- Migration 00010: Zeabur Dynamic Placement Reservation (Phase 2)
-- ============================================================================
-- Relaxes NOT NULL constraints on token/endpoint columns so that the
-- reservation RPC can insert a placeholder instances row with only required
-- fields. These fields are populated by provision.ts after infra is created.
--
-- Adds reserve_zeabur_placement RPC that atomically:
--   1. Selects a preferred OR auto-balanced Zeabur server (FOR UPDATE)
--   2. Inserts a placeholder instances row with status='provisioning'
--   in the SAME transaction, avoiding last-slot race conditions.
--
-- Also adds retire_zeabur_server RPC for safe server retirement.
-- ============================================================================

-- Step 1: Relax NOT NULL on token/endpoint columns to allow partial INSERT
-- (provision.ts will populate these after infra creation)
ALTER TABLE instances
  ALTER COLUMN internal_endpoint DROP NOT NULL,
  ALTER COLUMN gateway_token DROP NOT NULL,
  ALTER COLUMN hooks_token DROP NOT NULL,
  ALTER COLUMN sidecar_admin_token DROP NOT NULL,
  ALTER COLUMN image_version DROP NOT NULL;

-- Add defaults so these columns are optional on INSERT
-- (sentinels will be replaced by provision.ts UPDATE after infra creation)
ALTER TABLE instances
  ALTER COLUMN internal_endpoint SET DEFAULT '',
  ALTER COLUMN gateway_token SET DEFAULT '',
  ALTER COLUMN hooks_token SET DEFAULT '',
  ALTER COLUMN sidecar_admin_token SET DEFAULT '',
  ALTER COLUMN image_version SET DEFAULT '';

-- ============================================================================
-- Atomic placement reservation with integrated instance placeholder INSERT
-- ============================================================================
--
-- Selection order:
--   1) If p_preferred_code is provided AND that server is active with free slot → pick it.
--   2) Else if p_allow_fallback=true (or p_preferred_code is NULL):
--        order active servers with free_slots>0 by
--        (free_slots DESC, region_hint match DESC, code ASC), pick the first,
--        and FOR UPDATE re-verify.
--   3) Else raise 23502 (exhausted).
--
-- Errors:
--   P0002  → preferred code unknown
--   23502  → no eligible server / preferred exhausted with allow_fallback=false
CREATE OR REPLACE FUNCTION reserve_zeabur_placement(
  p_member_id      uuid,
  p_preferred_code text,
  p_region_hint    text,
  p_allow_fallback boolean
) RETURNS TABLE(
  instance_id     uuid,
  server_id       uuid,
  server_code     text,
  project_id      text,
  environment_id  text
) AS $$
DECLARE
  picked_id       uuid;
  picked_code     text;
  picked_project  text;
  picked_env      text;
  picked_status   text;
  available_slots bigint;
  reused_id       uuid;
  new_id          uuid;
BEGIN
  -- Preferred path
  IF p_preferred_code IS NOT NULL THEN
    SELECT s.id, s.code, s.project_id, s.environment_id, s.status
      INTO picked_id, picked_code, picked_project, picked_env, picked_status
      FROM zeabur_servers s
      WHERE s.code = p_preferred_code
      FOR UPDATE;

    IF picked_id IS NULL THEN
      RAISE SQLSTATE 'P0002' USING MESSAGE = 'Server code not found: ' || p_preferred_code;
    END IF;

    IF picked_status = 'active' THEN
      SELECT zsl.free_slots INTO available_slots
        FROM zeabur_server_load zsl WHERE zsl.id = picked_id;
      IF available_slots IS NOT NULL AND available_slots > 0 THEN
        -- preferred wins; fall through to INSERT below
        NULL;
      ELSIF NOT p_allow_fallback THEN
        RAISE SQLSTATE '23502' USING MESSAGE = 'Preferred server exhausted: ' || p_preferred_code;
      ELSE
        picked_id := NULL; -- trigger fallback scan
      END IF;
    ELSIF NOT p_allow_fallback THEN
      RAISE SQLSTATE '23502' USING MESSAGE = 'Preferred server not active: ' || p_preferred_code;
    ELSE
      picked_id := NULL; -- trigger fallback scan
    END IF;
  END IF;

  -- Auto-balance / fallback
  -- Use FOR UPDATE SKIP LOCKED to:
  --   1. Lock the zeabur_servers row atomically with our selection
  --   2. Skip rows locked by concurrent provisioners (who hold them during INSERT)
  --   3. Avoid the race where all concurrent callers see the same "best" row
  --      before acquiring the lock.
  IF picked_id IS NULL THEN
    SELECT s.id, s.code, s.project_id, s.environment_id, s.status
      INTO picked_id, picked_code, picked_project, picked_env, picked_status
      FROM zeabur_servers s
      WHERE s.status = 'active'
      AND EXISTS (
        SELECT 1 FROM zeabur_server_load zsl
        WHERE zsl.id = s.id AND zsl.free_slots > 0
      )
      ORDER BY (SELECT zsl.free_slots FROM zeabur_server_load zsl WHERE zsl.id = s.id) DESC,
               (CASE WHEN p_region_hint IS NOT NULL
                      AND s.region_hint = p_region_hint THEN 0 ELSE 1 END) ASC,
               s.code ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED;

    IF picked_id IS NULL THEN
      RAISE SQLSTATE '23502' USING MESSAGE = 'No active server with free slots';
    END IF;

    -- Re-verify capacity under the lock
    SELECT zsl.free_slots INTO available_slots
      FROM zeabur_server_load zsl WHERE zsl.id = picked_id;

    IF picked_status <> 'active' OR available_slots IS NULL OR available_slots <= 0 THEN
      RAISE SQLSTATE '23502' USING MESSAGE = 'Chosen server exhausted under lock';
    END IF;
  END IF;

  -- ── Reservation INSERT (or reuse destroyed row) in same tx ──────────────
  SELECT i.id INTO reused_id
    FROM instances i
    WHERE i.member_id = p_member_id AND i.status = 'destroyed'
    FOR UPDATE;

  IF reused_id IS NOT NULL THEN
    UPDATE instances SET
      status = 'provisioning',
      provider = 'zeabur',
      region = picked_code,
      zeabur_project_id = picked_project,
      zeabur_environment_id = picked_env,
      zeabur_service_id = NULL,
      created_at = now()
    WHERE id = reused_id;
    instance_id := reused_id;
  ELSE
    INSERT INTO instances (
      member_id, provider, region, status,
      zeabur_project_id, zeabur_environment_id,
      internal_endpoint, gateway_token, hooks_token,
      sidecar_admin_token, image_version
    )
    VALUES (
      p_member_id, 'zeabur', picked_code, 'provisioning',
      picked_project, picked_env,
      '', '', '', '', ''
    )
    RETURNING id INTO new_id;
    instance_id := new_id;
  END IF;

  server_id := picked_id;
  server_code := picked_code;
  project_id := picked_project;
  environment_id := picked_env;
  RETURN NEXT;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Safe server retirement
-- ============================================================================
-- Lock the zeabur_servers row, verify no live instances, then retire.
-- Raises errors if: already retired, or live instances exist.
CREATE OR REPLACE FUNCTION retire_zeabur_server(
  p_id uuid
) RETURNS void AS $$
DECLARE
  current_status text;
  live_instance_count bigint;
BEGIN
  -- Lock the server row
  SELECT s.status
    INTO current_status
    FROM zeabur_servers s
    WHERE s.id = p_id
    FOR UPDATE;

  IF current_status IS NULL THEN
    RAISE SQLSTATE '42P01' USING MESSAGE = 'Server not found';
  END IF;

  IF current_status = 'retired' THEN
    RAISE SQLSTATE '23505' USING MESSAGE = 'Server already retired';
  END IF;

  -- Read live instance count from the view (it already counts status IN ('provisioning', 'running', 'stopped', 'error'))
  SELECT zsl.live_instance_count INTO live_instance_count
    FROM zeabur_server_load zsl
    WHERE zsl.id = p_id;

  -- Error code 23502 (not_null_violation) is used as the exhaustion signal
  -- for consistency with reservation RPC
  IF live_instance_count IS NULL OR live_instance_count > 0 THEN
    RAISE SQLSTATE '23502' USING MESSAGE = 'Server has live instances';
  END IF;

  -- Safe to retire
  UPDATE zeabur_servers
    SET status = 'retired'
    WHERE id = p_id;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Phase 1 choose_zeabur_placement is superseded; drop to avoid drift.
-- ============================================================================
DROP FUNCTION IF EXISTS choose_zeabur_placement(text);
