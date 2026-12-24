-- Slice 2: least-privilege publisher role for POST /api/editions.
-- Spec: specs/slice-2-publish-api.md section B. Safe to re-run.
--
-- The app connects as caughtup_publisher (CAUGHTUP_PUBLISHER_DB_URL, through
-- the Supabase transaction pooler) instead of using the service-role key.
-- It may only SELECT and INSERT editions and stories. The slice 1
-- immutability triggers still block UPDATE / DELETE / TRUNCATE for it.
--
-- This migration never sets a password or LOGIN. On the hosted project the
-- role gets LOGIN and a password out of band (never committed):
--   alter role caughtup_publisher with login password '<generated secret>';

-- ---------------------------------------------------------------------------
-- 1. Role (idempotent). An existing role with any elevated attribute fails
-- the migration loudly instead of being silently trusted.
-- ---------------------------------------------------------------------------
do $$
declare
  r pg_roles%rowtype;
begin
  select * into r from pg_roles where rolname = 'caughtup_publisher';

  if not found then
    create role caughtup_publisher nologin noinherit nobypassrls;
  elsif r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb
    or r.rolreplication or r.rolinherit
  then
    raise exception 'caughtup_publisher exists with elevated attributes; fix it by hand before migrating';
  end if;
end
$$;

alter role caughtup_publisher set statement_timeout = '5s';

-- Lets the migration owner (postgres) SET ROLE caughtup_publisher, which the
-- pgTAP tests need. INHERIT FALSE (PostgreSQL 16+): postgres does not pick up
-- the publisher's privileges or RLS policies, it can only switch to the role.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'postgres') then
    return;
  end if;

  if current_setting('server_version_num')::int >= 160000 then
    if not pg_has_role('postgres', 'caughtup_publisher', 'SET') then
      execute 'grant caughtup_publisher to postgres with inherit false, set true';
    end if;
  elsif not pg_has_role('postgres', 'caughtup_publisher', 'MEMBER') then
    execute 'grant caughtup_publisher to postgres';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Grants: exactly USAGE on public and SELECT, INSERT on editions/stories.
-- Nothing on ratings, finish_answers, the private schema, or auth.
-- ---------------------------------------------------------------------------
grant usage on schema public to caughtup_publisher;
grant select, insert on table public.editions, public.stories to caughtup_publisher;

-- ---------------------------------------------------------------------------
-- 3. RLS (already enabled and forced on both tables by slice 1).
-- ---------------------------------------------------------------------------
drop policy if exists editions_publisher_select on public.editions;
create policy editions_publisher_select on public.editions
  for select to caughtup_publisher
  using (true);

drop policy if exists editions_publisher_insert on public.editions;
create policy editions_publisher_insert on public.editions
  for insert to caughtup_publisher
  with check (true);

drop policy if exists stories_publisher_select on public.stories;
create policy stories_publisher_select on public.stories
  for select to caughtup_publisher
  using (true);

drop policy if exists stories_publisher_insert on public.stories;
create policy stories_publisher_insert on public.stories
  for insert to caughtup_publisher
  with check (true);
