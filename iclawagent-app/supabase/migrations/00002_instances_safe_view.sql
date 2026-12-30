-- ============================================================================
-- Migration 00002: instances_safe view — restrict token exposure
-- ============================================================================
-- Problem: The `instances_select_own` RLS policy allows authenticated users to
-- SELECT all columns including sensitive tokens (gateway_token, hooks_token,
-- sidecar_admin_token) and internal_endpoint.
--
-- Fix: Create an `instances_safe` view that excludes token columns, drop the
-- permissive SELECT policy on the base table, and grant authenticated access
-- only through the view.
--
-- Service-role clients (orchestrator, gatekeeper, webhooks) are unaffected —
-- they bypass RLS and access the base table directly.
-- ============================================================================

-- 1. Drop the existing permissive SELECT policy so authenticated users can no
--    longer read the base table directly (no matching policy → 0 rows returned).
DROP POLICY IF EXISTS instances_select_own ON instances;

-- 2. Create a security-barrier view that excludes sensitive columns.
--    security_invoker = false: the view executes as its owner (postgres), which
--    bypasses RLS on the base table. Row-level filtering is enforced by the
--    embedded WHERE clause using auth.uid().
CREATE VIEW instances_safe
  WITH (security_barrier = true, security_invoker = false)
AS
SELECT
  id,
  member_id,
  fly_machine_id,
  fly_volume_id,
  fly_app_name,
  region,
  status,
  image_version,
  created_at,
  last_health_at
FROM instances
WHERE member_id = auth.uid();

-- 3. Grant SELECT on the safe view to authenticated users only.
GRANT SELECT ON instances_safe TO authenticated;

-- ============================================================================
-- Rollback instructions (manual):
--
--   DROP VIEW IF EXISTS instances_safe;
--   CREATE POLICY instances_select_own ON instances
--     FOR SELECT USING (member_id = auth.uid());
--   GRANT SELECT ON instances TO authenticated;
-- ============================================================================
