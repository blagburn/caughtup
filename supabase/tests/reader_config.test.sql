-- reader_config RLS (specs/reader-customization.md)
begin;

create extension if not exists pgtap;
set local search_path = public, extensions;

select plan(7);

select has_table('public'::name, 'reader_config'::name, 'public.reader_config exists');

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'owner@example.com', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'other@example.com', now(), now())
on conflict (id) do nothing;

insert into private.allowlist (email)
values ('owner@example.com')
on conflict (email) do nothing;

-- anon locked out
set local role anon;
select throws_ok($$select * from public.reader_config$$, '42501', null, 'anon cannot select reader_config');

-- non-reader sees empty
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","email":"other@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
select is_empty($$select id from public.reader_config$$, 'non-reader cannot select reader_config');

-- reader can read default row
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","email":"owner@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
select results_eq(
  $$select count(*)::int from public.reader_config$$,
  ARRAY[1],
  'reader can select reader_config'
);

select lives_ok(
  $$update public.reader_config set timezone = 'America/Chicago' where id = 'default'$$,
  'reader can update reader_config'
);

-- publisher read-only (pgtap lives in extensions; role needs USAGE after SET ROLE)
reset role;
grant usage on schema extensions to caughtup_publisher;
set local role caughtup_publisher;
select results_eq(
  $$select count(*)::int from public.reader_config$$,
  ARRAY[1],
  'publisher can select reader_config'
);
select throws_ok(
  $$update public.reader_config set timezone = 'UTC' where id = 'default'$$,
  '42501', null, 'publisher cannot update reader_config'
);

reset role;
select * from finish();
rollback;