-- ============================================================================
-- Migration 00006: Multi-provider support for instances table
-- ============================================================================
-- Adds provider column (flyio / zeabur), Zeabur-specific columns,
-- public_endpoint, and relaxes Fly-specific NOT NULL constraints so that
-- Zeabur instances (which lack fly_machine_id / fly_volume_id) can coexist.
--
-- Existing Fly.io rows are unaffected — provider defaults to 'flyio' and
-- fly_machine_id / fly_volume_id retain their current values.
-- ============================================================================

-- 1. Add provider column with default to keep backward compat
ALTER TABLE instances
  ADD COLUMN provider TEXT NOT NULL DEFAULT 'flyio';

-- 2. Relax fly_machine_id: allow NULL for Zeabur instances
ALTER TABLE instances
  ALTER COLUMN fly_machine_id DROP NOT NULL;

-- Replace the inline UNIQUE constraint with a partial unique index
-- (only enforced when the value is non-null)
ALTER TABLE instances
  DROP CONSTRAINT instances_fly_machine_id_key;

CREATE UNIQUE INDEX uq_instances_fly_machine_id
  ON instances (fly_machine_id)
  WHERE fly_machine_id IS NOT NULL;

-- 3. Relax fly_volume_id: allow NULL for Zeabur instances
ALTER TABLE instances
  ALTER COLUMN fly_volume_id DROP NOT NULL;

-- 4. Add Zeabur-specific columns
ALTER TABLE instances
  ADD COLUMN zeabur_service_id     TEXT,
  ADD COLUMN zeabur_project_id     TEXT,
  ADD COLUMN zeabur_environment_id TEXT;

-- 5. Add public_endpoint (Zeabur: required; Fly.io: optional)
ALTER TABLE instances
  ADD COLUMN public_endpoint TEXT;

-- 6. Add index on provider for filtered queries
CREATE INDEX idx_instances_provider ON instances (provider);

-- 7. Recreate instances_safe view to include new columns
DROP VIEW IF EXISTS instances_safe;

CREATE VIEW instances_safe
  WITH (security_barrier = true, security_invoker = false)
AS
SELECT
  id,
  member_id,
  fly_machine_id,
  fly_volume_id,
  fly_app_name,
  provider,
  region,
  status,
  image_version,
  created_at,
  last_health_at,
  public_endpoint
FROM instances
WHERE member_id = auth.uid();

GRANT SELECT ON instances_safe TO authenticated;

-- ============================================================================
-- Rollback instructions (manual):
--
--   DROP VIEW IF EXISTS instances_safe;
--   DROP INDEX IF EXISTS idx_instances_provider;
--   ALTER TABLE instances DROP COLUMN IF EXISTS public_endpoint;
--   ALTER TABLE instances DROP COLUMN IF EXISTS zeabur_environment_id;
--   ALTER TABLE instances DROP COLUMN IF EXISTS zeabur_project_id;
--   ALTER TABLE instances DROP COLUMN IF EXISTS zeabur_service_id;
--   ALTER TABLE instances ALTER COLUMN fly_volume_id SET NOT NULL;
--   DROP INDEX IF EXISTS uq_instances_fly_machine_id;
--   ALTER TABLE instances ADD CONSTRAINT instances_fly_machine_id_key UNIQUE (fly_machine_id);
--   ALTER TABLE instances ALTER COLUMN fly_machine_id SET NOT NULL;
--   ALTER TABLE instances DROP COLUMN IF EXISTS provider;
--   -- Then re-run 00002 to recreate the original instances_safe view.
-- ============================================================================
