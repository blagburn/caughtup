-- Slice 2 pgTAP publisher role, least-privilege grants, RLS & immutability tests (spec B, AT-23)
begin;

create extension if not exists pgtap;
set local search_path = public, extensions;

select plan(57);

-- Seed fixture users in auth.users and ensure Matt is in private.allowlist (rolled back at end)
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'owner@example.com', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'other@example.com', now(), now())
on conflict (id) do nothing;

insert into private.allowlist (email)
values ('owner@example.com')
on conflict (email) do nothing;

-- 1..8: caughtup_publisher role flags, no password, no bypassrls, and 5s statement_timeout
select ok(
  exists (select 1 from pg_roles where rolname = 'caughtup_publisher'),
  'caughtup_publisher role exists'
);
select is(
  (select rolcanlogin from pg_roles where rolname = 'caughtup_publisher'),
  false,
  'caughtup_publisher is NOLOGIN in committed migrations'
);
select is(
  (select rolinherit from pg_roles where rolname = 'caughtup_publisher'),
  false,
  'caughtup_publisher is NOINHERIT'
);
select is(
  (select rolbypassrls from pg_roles where rolname = 'caughtup_publisher'),
  false,
  'caughtup_publisher has NOBYPASSRLS (no BYPASSRLS)'
);
select is(
  (select rolsuper from pg_roles where rolname = 'caughtup_publisher'),
  false,
  'caughtup_publisher is not a superuser'
);
select is(
  (select rolcreaterole or rolcreatedb or rolreplication from pg_roles where rolname = 'caughtup_publisher'),
  false,
  'caughtup_publisher cannot create roles, create databases, or replicate'
);
select is(
  (select rolpassword is null from pg_authid where rolname = 'caughtup_publisher'),
  true,
  'migration never sets a password on caughtup_publisher'
);
select ok(
  exists (
    select 1
    from pg_roles
    where rolname = 'caughtup_publisher'
      and rolconfig @> ARRAY['statement_timeout=5s']
  ),
  'caughtup_publisher sets statement_timeout = 5s'
);

-- 9..28: Exact least-privilege schema, table, and function grants
select ok(
  has_schema_privilege('caughtup_publisher', 'public', 'usage'),
  'caughtup_publisher has USAGE on schema public'
);
select ok(
  not has_schema_privilege('caughtup_publisher', 'public', 'create'),
  'caughtup_publisher has no CREATE on schema public'
);
select ok(
  not has_schema_privilege('caughtup_publisher', 'private', 'usage'),
  'caughtup_publisher has no USAGE on schema private'
);
select ok(
  not has_schema_privilege('caughtup_publisher', 'auth', 'usage'),
  'caughtup_publisher has no USAGE on schema auth'
);
select ok(
  has_table_privilege('caughtup_publisher', 'public.editions', 'select'),
  'caughtup_publisher has SELECT on public.editions'
);
select ok(
  has_table_privilege('caughtup_publisher', 'public.editions', 'insert'),
  'caughtup_publisher has INSERT on public.editions'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.editions', 'update'),
  'caughtup_publisher has no UPDATE grant on public.editions'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.editions', 'delete'),
  'caughtup_publisher has no DELETE grant on public.editions'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.editions', 'truncate'),
  'caughtup_publisher has no TRUNCATE grant on public.editions'
);
select ok(
  has_table_privilege('caughtup_publisher', 'public.stories', 'select'),
  'caughtup_publisher has SELECT on public.stories'
);
select ok(
  has_table_privilege('caughtup_publisher', 'public.stories', 'insert'),
  'caughtup_publisher has INSERT on public.stories'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.stories', 'update'),
  'caughtup_publisher has no UPDATE grant on public.stories'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.stories', 'delete'),
  'caughtup_publisher has no DELETE grant on public.stories'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.stories', 'truncate'),
  'caughtup_publisher has no TRUNCATE grant on public.stories'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.ratings', 'select'),
  'caughtup_publisher has no SELECT on public.ratings'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.ratings', 'insert'),
  'caughtup_publisher has no INSERT on public.ratings'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.finish_answers', 'select'),
  'caughtup_publisher has no SELECT on public.finish_answers'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'public.finish_answers', 'insert'),
  'caughtup_publisher has no INSERT on public.finish_answers'
);
select ok(
  not has_table_privilege('caughtup_publisher', 'private.allowlist', 'select'),
  'caughtup_publisher has no SELECT on private.allowlist'
);
select ok(
  not has_function_privilege('caughtup_publisher', 'private.is_matt()', 'execute'),
  'caughtup_publisher cannot execute private.is_matt()'
);

-- 29..32: Exact RLS policies for caughtup_publisher
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'editions'
      and policyname = 'editions_publisher_select'
      and roles = ARRAY['caughtup_publisher']::name[]
      and cmd = 'SELECT'
  ),
  'editions_publisher_select RLS policy exists for caughtup_publisher'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'editions'
      and policyname = 'editions_publisher_insert'
      and roles = ARRAY['caughtup_publisher']::name[]
      and cmd = 'INSERT'
  ),
  'editions_publisher_insert RLS policy exists for caughtup_publisher'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'stories'
      and policyname = 'stories_publisher_select'
      and roles = ARRAY['caughtup_publisher']::name[]
      and cmd = 'SELECT'
  ),
  'stories_publisher_select RLS policy exists for caughtup_publisher'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'stories'
      and policyname = 'stories_publisher_insert'
      and roles = ARRAY['caughtup_publisher']::name[]
      and cmd = 'INSERT'
  ),
  'stories_publisher_insert RLS policy exists for caughtup_publisher'
);

-- 33..49: Runtime behavior as caughtup_publisher
-- Test-only, rolled back with the transaction: pgTAP lives in the extensions
-- schema, and the least-privilege role (correctly) has no USAGE there, so the
-- assertion functions would not resolve after SET ROLE. The migration never
-- grants this; tests 1..32 above check the role's committed privileges first.
grant usage on schema extensions to caughtup_publisher;

set local role caughtup_publisher;

select lives_ok(
  $$insert into public.editions (id, date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', '2026-11-20', 'morning', 'B', '2026-11-20T12:30:00Z', '2026-11-21T00:30:00Z', '{"schemaVersion":1,"sections":[]}'::jsonb, 5)$$,
  'caughtup_publisher can insert editions'
);
select lives_ok(
  $$insert into public.stories (id, edition_id, section_key, story_key, position)
    values ('ffffffff-ffff-4fff-8fff-ffffffffff01', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'front', 'publisher-story-1', 0)$$,
  'caughtup_publisher can insert stories'
);
select results_eq(
  $$select count(*)::int from public.editions where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'$$,
  ARRAY[1],
  'caughtup_publisher can select editions'
);
select results_eq(
  $$select count(*)::int from public.stories where id = 'ffffffff-ffff-4fff-8fff-ffffffffff01'$$,
  ARRAY[1],
  'caughtup_publisher can select stories'
);

select throws_ok(
  $$update public.editions set reads_used = 9 where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'$$,
  null, null, 'caughtup_publisher cannot update editions'
);
select throws_ok(
  $$delete from public.editions where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'$$,
  null, null, 'caughtup_publisher cannot delete editions'
);
select throws_ok(
  $$truncate public.editions cascade$$,
  null, null, 'caughtup_publisher cannot truncate editions'
);

select throws_ok(
  $$update public.stories set position = 9 where id = 'ffffffff-ffff-4fff-8fff-ffffffffff01'$$,
  null, null, 'caughtup_publisher cannot update stories'
);
select throws_ok(
  $$delete from public.stories where id = 'ffffffff-ffff-4fff-8fff-ffffffffff01'$$,
  null, null, 'caughtup_publisher cannot delete stories'
);
select throws_ok(
  $$truncate public.stories$$,
  null, null, 'caughtup_publisher cannot truncate stories'
);

select throws_ok(
  $$select * from public.ratings$$,
  '42501', null, 'caughtup_publisher cannot select ratings'
);
select throws_ok(
  $$insert into public.ratings (user_id, edition_id, story_key, style, vote)
    values ('11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'publisher-story-1', 'B', 'up')$$,
  '42501', null, 'caughtup_publisher cannot insert ratings'
);
select throws_ok(
  $$select * from public.finish_answers$$,
  '42501', null, 'caughtup_publisher cannot select finish_answers'
);
select throws_ok(
  $$insert into public.finish_answers (user_id, edition_id, style, answer)
    values ('11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'B', 'yes')$$,
  '42501', null, 'caughtup_publisher cannot insert finish_answers'
);
select throws_ok(
  $$select * from private.allowlist$$,
  '42501', null, 'caughtup_publisher cannot read private.allowlist'
);
select throws_ok(
  $$select private.is_matt()$$,
  '42501', null, 'caughtup_publisher cannot execute private.is_matt()'
);
select throws_ok(
  $$select * from auth.users$$,
  '42501', null, 'caughtup_publisher cannot read auth.users'
);

-- 50..54: anon and authenticated (including Matt) still cannot insert editions or stories, while Matt can read published editions
reset role;
set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
set local "request.jwt.claim.role" = 'anon';
set local "request.jwt.claim.sub" = '';

select throws_ok(
  $$insert into public.editions (date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('2026-11-24', 'morning', 'A', now(), now() + interval '12 hours', '{}'::jsonb, 0)$$,
  '42501', null, 'anon still cannot insert editions'
);
select throws_ok(
  $$insert into public.stories (edition_id, section_key, story_key, position)
    values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'ai', 'anon-blocked', 1)$$,
  '42501', null, 'anon still cannot insert stories'
);

reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","email":"owner@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
set local "request.jwt.claim.email" = 'owner@example.com';

select throws_ok(
  $$insert into public.editions (date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('2026-11-25', 'morning', 'B', now(), now() + interval '12 hours', '{}'::jsonb, 0)$$,
  '42501', null, 'authenticated Matt still cannot insert editions'
);
select throws_ok(
  $$insert into public.stories (edition_id, section_key, story_key, position)
    values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'ai', 'matt-blocked', 1)$$,
  '42501', null, 'authenticated Matt still cannot insert stories'
);
select results_eq(
  $$select count(*)::int from public.editions where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'$$,
  ARRAY[1],
  'authenticated Matt can select edition inserted by caughtup_publisher'
);

-- 55..57: Defense in depth - Slice 1 immutability triggers still block UPDATE/DELETE/TRUNCATE for caughtup_publisher even if granted
reset role;
grant update, delete, truncate on table public.editions, public.stories to caughtup_publisher;
-- public.taste_votes references public.stories by FK, so TRUNCATE must name it too
-- or the FK check (0A000) fires before the immutability trigger. Test-only, rolled back.
grant truncate on table public.taste_votes to caughtup_publisher;
create policy temp_editions_update on public.editions for update to caughtup_publisher using (true) with check (true);
create policy temp_stories_delete on public.stories for delete to caughtup_publisher using (true);

set local role caughtup_publisher;

select throws_ok(
  $$update public.editions set reads_used = 2 where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'$$,
  '23001', null, 'editions_immutable trigger blocks UPDATE for caughtup_publisher'
);
select throws_ok(
  $$delete from public.stories where id = 'ffffffff-ffff-4fff-8fff-ffffffffff01'$$,
  '23001', null, 'stories_immutable trigger blocks DELETE for caughtup_publisher'
);
select throws_ok(
  $$truncate public.stories, public.taste_votes$$,
  '23001', null, 'stories_immutable trigger blocks TRUNCATE for caughtup_publisher'
);

reset role;
select * from finish();
rollback;
