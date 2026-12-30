-- Read-only Postgres role for AI tooling (Claude Code + Supabase CLI / psql).
-- Re-runnable: every run converges the role to the same restricted state,
-- including resetting attributes, memberships, and previously held privileges.
--
-- Access scope (by design):
--   * Schema metadata and non-RLS operational tables (e.g. zeabur_servers).
--   * Member tables are RLS-protected and auth.uid() is NULL for this login,
--     so they return zero rows. Never grant BYPASSRLS to this role.
--   * Credential-bearing tables are explicitly excluded (blocklist below).
--     When adding a new table that stores secrets, add it to that blocklist.
--
-- Not a migration on purpose: roles are cluster-level and the password is a
-- secret passed in at run time, so this must not go through `supabase db push`.
--
-- How to run:
--   1. Edit the set_config(...) line below and put in a strong random password.
--   2. Run the whole file in the Supabase Dashboard SQL Editor (as postgres),
--      or via psql:
--        psql "postgresql://postgres.your-project-ref:<POSTGRES_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
--          -f iclawagent-app/supabase/scripts/claude_readonly_role.sql
--   3. Do not commit the file with the real password; revert the placeholder
--      after running (the password lives only in your .env connection string).
--
-- Afterwards set SUPABASE_READONLY_DB_URL in your shell / .env (not committed):
--   postgresql://claude_readonly.your-project-ref:<PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres

begin;

-- >>> EDIT THIS LINE before running: replace CHANGE_ME with a strong password.
select set_config('app.claude_ro_password', 'CHANGE_ME', false);

do $$
begin
  if current_setting('app.claude_ro_password') = 'CHANGE_ME' then
    raise exception 'Set a real password in the set_config(...) line at the top of this script first.';
  end if;
end
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'claude_readonly') then
    create role claude_readonly login;
  end if;
end
$$;

-- Converge role attributes on every run. Supabase's postgres role is not a
-- real superuser, so SUPERUSER/REPLICATION/BYPASSRLS may only be touched when
-- they are actually set (which would itself be an out-of-band escalation).
alter role claude_readonly with
  login
  nocreatedb
  nocreaterole
  noinherit
  connection limit 3;

do $$
declare
  r record;
begin
  select rolsuper, rolreplication, rolbypassrls
    into r
    from pg_roles
   where rolname = 'claude_readonly';
  if r.rolsuper or r.rolreplication or r.rolbypassrls then
    -- Requires superuser; if this fails, the role was escalated out of band
    -- and must be fixed by the platform/superuser before use.
    execute 'alter role claude_readonly with nosuperuser noreplication nobypassrls';
  end if;
end
$$;

do $$
begin
  execute format(
    'alter role claude_readonly with password %L',
    current_setting('app.claude_ro_password')
  );
end
$$;

-- Drop any role memberships acquired out of band.
do $$
declare
  m record;
begin
  for m in
    select roleid::regrole::text as granted_role
    from pg_auth_members
    where member = 'claude_readonly'::regrole
  loop
    execute format('revoke %s from claude_readonly', m.granted_role);
  end loop;
end
$$;

-- Reset privileges before granting, so reruns remove anything no longer intended.
revoke all on all tables in schema public from claude_readonly;
revoke all on all sequences in schema public from claude_readonly;
revoke all on all functions in schema public from claude_readonly;
revoke all on schema public from claude_readonly;

-- Defense in depth: default to read-only transactions, cap runaway queries.
-- These are session defaults, not hard guarantees; the hard guarantee is that
-- the role holds SELECT-only grants and every function in this repo is
-- SECURITY INVOKER, so mutating RPCs fail without write privileges.
alter role claude_readonly set default_transaction_read_only = on;
alter role claude_readonly set statement_timeout = '30s';

grant usage on schema public to claude_readonly;
grant select on all tables in schema public to claude_readonly;
grant select on all sequences in schema public to claude_readonly;

-- Blocklist: credential-bearing tables stay unreadable even at the grant level
-- (RLS already hides their rows, this removes the column grants entirely).
do $$
declare
  t text;
begin
  foreach t in array array[
    'member_llm_credentials',   -- api_key_enc
    'member_telegram_bots',     -- bot_token_enc
    'member_configs',           -- google_oauth_token_enc
    'telegram_link_tokens',     -- one-time link tokens
    'instances'                 -- gateway_token / hooks_token / sidecar_admin_token (plaintext)
  ]
  loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on table public.%I from claude_readonly', t);
    end if;
  end loop;
end
$$;

-- Tables created by postgres in future migrations stay readable by default;
-- new secret-bearing tables must be added to the blocklist above.
alter default privileges for role postgres in schema public
  grant select on tables to claude_readonly;

commit;
