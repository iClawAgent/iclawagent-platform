-- ============================================================================
-- iClawAgent Admin Bootstrap Seed
-- ============================================================================
-- Run AFTER the first admin account is created in Supabase Auth.
-- Usage:
--   1. Create admin user via Supabase Dashboard → Authentication → Users
--      or via service role API: supabaseAdmin.auth.admin.createUser(...)
--   2. Execute this seed to insert into backoffice `users` table.
-- ============================================================================

INSERT INTO users (id, email, role, created_at)
SELECT id, email, 'admin', now()
FROM auth.users
WHERE email = 'admin@example.com'
ON CONFLICT (id) DO UPDATE SET role = 'admin';
