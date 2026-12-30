-- ============================================================================
-- Migration 00012: Fix retire_zeabur_server NOT FOUND error code
-- ============================================================================
-- The previous implementation raised SQLSTATE '42P01' for a missing server id.
-- '42P01' is a DDL-level error ("undefined table") and maps to a generic 500
-- in the service layer. This migration replaces the function so that a missing
-- id raises P0002 ("no_data_found"), which the service layer maps to NotFoundError
-- and returns HTTP 404 not_found — matching the API contract.
--
-- NOTE: do NOT edit migrations 00009, 00010, or 00011. This is a forward migration.
-- ============================================================================

CREATE OR REPLACE FUNCTION retire_zeabur_server(
  p_id uuid
) RETURNS void AS $$
DECLARE
  current_status text;
  live_count bigint;
BEGIN
  -- Lock the server row and read its status.
  SELECT s.status
    INTO current_status
    FROM zeabur_servers s
    WHERE s.id = p_id
    FOR UPDATE;

  -- P0002 = no_data_found: server with this id does not exist.
  IF current_status IS NULL THEN
    RAISE SQLSTATE 'P0002' USING MESSAGE = 'Server not found: ' || p_id;
  END IF;

  IF current_status = 'retired' THEN
    -- Use 23505 (unique_violation) as the already-retired signal, consistent
    -- with the previous convention in this codebase.
    RAISE SQLSTATE '23505' USING MESSAGE = 'Server already retired';
  END IF;

  -- Read live instance count from the aggregate view.
  SELECT zsl.live_instance_count INTO live_count
    FROM zeabur_server_load zsl
    WHERE zsl.id = p_id;

  IF live_count IS NULL OR live_count > 0 THEN
    RAISE SQLSTATE '23502' USING MESSAGE = 'Server has live instances';
  END IF;

  UPDATE zeabur_servers
    SET status = 'retired'
    WHERE id = p_id;
END;
$$ LANGUAGE plpgsql;
