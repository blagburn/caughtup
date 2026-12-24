-- Slice 1 pgTAP RLS & immutability acceptance tests (spec AT-4)
begin;

create extension if not exists pgtap;
set local search_path = public, extensions;

select plan(118);

-- 1..12: Schema, tables, helper function, SECURITY DEFINER, and RLS flags
select has_schema('private', 'private schema exists');
select has_table('private'::name, 'allowlist'::name, 'private.allowlist exists');
select has_function('private'::name, 'is_matt'::name, ARRAY[]::text[], 'private.is_matt() exists');
select has_function('private'::name, 'is_reader'::name, ARRAY[]::text[], 'private.is_reader() exists');
select has_column('private'::name, 'allowlist'::name, 'x_user_id'::name, 'private.allowlist.x_user_id exists');
select has_table('public'::name, 'editions'::name, 'public.editions exists');
select has_table('public'::name, 'stories'::name, 'public.stories exists');
select has_table('public'::name, 'ratings'::name, 'public.ratings exists');
select has_table('public'::name, 'finish_answers'::name, 'public.finish_answers exists');

select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.editions'::regclass),
  'RLS enabled and forced on public.editions'
);
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.stories'::regclass),
  'RLS enabled and forced on public.stories'
);
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.ratings'::regclass),
  'RLS enabled and forced on public.ratings'
);
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.finish_answers'::regclass),
  'RLS enabled and forced on public.finish_answers'
);
select ok(
  (select prosecdef from pg_proc where oid = 'private.is_matt()'::regprocedure),
  'private.is_matt() is SECURITY DEFINER'
);

-- Seed fixture users in auth.users and ensure Matt is in private.allowlist (rolled back at end)
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'owner@example.com', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'other@example.com', now(), now())
on conflict (id) do nothing;

insert into private.allowlist (email, x_user_id)
values ('owner@example.com', 4242424242)
on conflict (email) do update set x_user_id = excluded.x_user_id;

-- 13..14: service_role can insert editions and stories
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
set local "request.jwt.claim.role" = 'service_role';
set local "request.jwt.claim.sub" = '';

select lives_ok(
  $$insert into public.editions (id, date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-11-20', 'morning', 'A', now(), now() + interval '12 hours', '{"sections":[]}'::jsonb, 12)$$,
  'service_role can insert edition'
);

select lives_ok(
  $$insert into public.stories (id, edition_id, section_key, story_key, position)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'front', 'lead-story', 1)$$,
  'service_role can insert story'
);

-- 15..32: anon is completely locked out of private.allowlist and all 4 public tables
reset role;
set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
set local "request.jwt.claim.role" = 'anon';
set local "request.jwt.claim.sub" = '';

select throws_ok($$select private.is_matt()$$, '42501', null, 'anon cannot execute private.is_matt()');
select throws_ok($$select * from private.allowlist$$, null, null, 'anon cannot select private.allowlist');

select throws_ok($$select * from public.editions$$, '42501', null, 'anon cannot select editions');
select throws_ok(
  $$insert into public.editions (date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('2026-11-21', 'morning', 'A', now(), now() + interval '12 hours', '{}'::jsonb, 0)$$,
  '42501', null, 'anon cannot insert editions'
);
select throws_ok($$update public.editions set reads_used = 1$$, '42501', null, 'anon cannot update editions');
select throws_ok($$delete from public.editions$$, '42501', null, 'anon cannot delete editions');

select throws_ok($$select * from public.stories$$, '42501', null, 'anon cannot select stories');
select throws_ok(
  $$insert into public.stories (id, edition_id, section_key, story_key, position)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ai', 'anon-story', 2)$$,
  '42501', null, 'anon cannot insert stories'
);
select throws_ok($$update public.stories set position = 99$$, '42501', null, 'anon cannot update stories');
select throws_ok($$delete from public.stories$$, '42501', null, 'anon cannot delete stories');

select throws_ok($$select * from public.ratings$$, '42501', null, 'anon cannot select ratings');
select throws_ok(
  $$insert into public.ratings (id, edition_id, story_key, style, vote)
    values ('cccccccc-cccc-4ccc-8ccc-cccccccccc01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'lead-story', 'A', 'up')$$,
  '42501', null, 'anon cannot insert ratings'
);
select throws_ok($$update public.ratings set vote = 'down'$$, '42501', null, 'anon cannot update ratings');
select throws_ok($$delete from public.ratings$$, '42501', null, 'anon cannot delete ratings');

select throws_ok($$select * from public.finish_answers$$, '42501', null, 'anon cannot select finish_answers');
select throws_ok(
  $$insert into public.finish_answers (id, edition_id, style, answer)
    values ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 'yes')$$,
  '42501', null, 'anon cannot insert finish_answers'
);
select throws_ok($$update public.finish_answers set answer = 'not_quite'$$, '42501', null, 'anon cannot update finish_answers');
select throws_ok($$delete from public.finish_answers$$, '42501', null, 'anon cannot delete finish_answers');

-- 33..39: authenticated non-allowlisted user cannot read editions/stories or write ratings/finish_answers
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","email":"other@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
set local "request.jwt.claim.email" = 'other@example.com';

select is(private.is_matt(), false, 'private.is_matt() returns false for non-allowlisted authenticated user');
select throws_ok($$select * from private.allowlist$$, null, null, 'authenticated user cannot select private.allowlist');
select is_empty($$select id from public.editions$$, 'non-allowlisted authenticated user sees zero editions');
select is_empty($$select id from public.stories$$, 'non-allowlisted authenticated user sees zero stories');

select throws_ok(
  $$insert into public.ratings (id, user_id, edition_id, story_key, style, vote)
    values ('cccccccc-cccc-4ccc-8ccc-cccccccccc02', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'lead-story', 'A', 'up')$$,
  '42501', null, 'non-allowlisted authenticated user cannot insert ratings'
);
select throws_ok(
  $$insert into public.finish_answers (id, user_id, edition_id, style, answer)
    values ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 'yes')$$,
  '42501', null, 'non-allowlisted authenticated user cannot insert finish_answers'
);
select throws_ok(
  $$insert into public.editions (date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('2026-11-22', 'morning', 'A', now(), now() + interval '12 hours', '{}'::jsonb, 0)$$,
  '42501', null, 'non-allowlisted authenticated user cannot insert editions'
);

-- 40..59: authenticated Matt (with mixed-case JWT email) has exact scoped access
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","email":"Owner@Example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
set local "request.jwt.claim.email" = 'Owner@Example.com';

select is(private.is_matt(), true, 'private.is_matt() returns true for allowlisted Matt');
select results_eq(
  $$select count(*)::int from public.editions where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  ARRAY[1],
  'Matt can select editions'
);
select results_eq(
  $$select count(*)::int from public.stories where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'$$,
  ARRAY[1],
  'Matt can select stories'
);

select lives_ok(
  $$insert into public.ratings (id, edition_id, story_key, style, vote)
    values ('cccccccc-cccc-4ccc-8ccc-cccccccccc03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'lead-story', 'A', 'up')$$,
  'Matt can insert his own rating'
);
select lives_ok(
  $$update public.ratings set vote = 'down' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  'Matt can update his own rating'
);
select results_eq(
  $$select vote from public.ratings where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  ARRAY['down'::text],
  'Matt rating update persisted'
);

select lives_ok(
  $$insert into public.finish_answers (id, edition_id, style, answer)
    values ('dddddddd-dddd-4ddd-8ddd-dddddddddd03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 'yes')$$,
  'Matt can insert his own finish_answer'
);
select lives_ok(
  $$update public.finish_answers set answer = 'not_quite' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$,
  'Matt can update his own finish_answer'
);
select results_eq(
  $$select answer from public.finish_answers where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$,
  ARRAY['not_quite'::text],
  'Matt finish_answer update persisted'
);

select throws_ok(
  $$delete from public.ratings where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  '42501', null, 'Matt cannot delete ratings'
);
select throws_ok(
  $$delete from public.finish_answers where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$,
  '42501', null, 'Matt cannot delete finish_answers'
);

select throws_ok(
  $$insert into public.editions (date, slot, style, published_at, next_edition_at, payload, reads_used)
    values ('2026-11-23', 'morning', 'A', now(), now() + interval '12 hours', '{}'::jsonb, 0)$$,
  '42501', null, 'Matt cannot insert editions'
);
select throws_ok(
  $$update public.editions set reads_used = 2 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  null, null, 'Matt cannot update editions'
);
select throws_ok(
  $$delete from public.editions where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  null, null, 'Matt cannot delete editions'
);

select throws_ok(
  $$insert into public.stories (id, edition_id, section_key, story_key, position)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ai', 'matt-story', 3)$$,
  '42501', null, 'Matt cannot insert stories'
);
select throws_ok(
  $$update public.stories set position = 5 where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'$$,
  null, null, 'Matt cannot update stories'
);
select throws_ok(
  $$delete from public.stories where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'$$,
  null, null, 'Matt cannot delete stories'
);

select throws_ok(
  $$insert into public.ratings (id, user_id, edition_id, story_key, style, vote)
    values ('cccccccc-cccc-4ccc-8ccc-cccccccccc04', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'other-story', 'A', 'up')$$,
  '42501', null, 'Matt cannot insert a rating with another user_id'
);
select throws_ok(
  $$update public.ratings set user_id = '22222222-2222-4222-8222-222222222222' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  '42501', null, 'Matt cannot reassign rating user_id via update'
);
select throws_ok(
  $$insert into public.finish_answers (id, user_id, edition_id, style, answer)
    values ('dddddddd-dddd-4ddd-8ddd-dddddddddd04', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 'yes')$$,
  '42501', null, 'Matt cannot insert a finish_answer with another user_id'
);

-- 60..63: immutability trigger blocks UPDATE and DELETE on editions and stories even as service_role
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
set local "request.jwt.claim.role" = 'service_role';
set local "request.jwt.claim.sub" = '';

select throws_ok(
  $$update public.editions set reads_used = 10 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  null, null, 'immutability trigger blocks service_role from updating editions'
);
select throws_ok(
  $$update public.stories set position = 10 where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'$$,
  null, null, 'immutability trigger blocks service_role from updating stories'
);
select throws_ok(
  $$delete from public.stories where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'$$,
  null, null, 'immutability trigger blocks service_role from deleting stories'
);
select throws_ok(
  $$delete from public.editions where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  null, null, 'immutability trigger blocks service_role from deleting editions'
);

-- 64..111: Fix round 1 (S3b function move, S3 NOT NULL / FK / check / update guards)
reset role;

-- 64..73: is_matt() exists only in the unexposed private schema, callable by authenticated only
select hasnt_function('public'::name, 'is_matt'::name, ARRAY[]::text[], 'public.is_matt() no longer exists (nothing to call via /rest/v1/rpc)');
select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon has no usage on schema private');
select ok(not has_table_privilege('anon', 'private.allowlist', 'select'), 'anon has no select on private.allowlist');
select ok(not has_table_privilege('authenticated', 'private.allowlist', 'select'), 'authenticated has no select on private.allowlist');
select ok(not has_function_privilege('anon', 'private.is_matt()', 'execute'), 'anon cannot execute private.is_matt()');
select ok(not has_function_privilege('service_role', 'private.is_matt()', 'execute'), 'service_role is not granted private.is_matt()');
select ok(has_function_privilege('authenticated', 'private.is_matt()', 'execute'), 'authenticated can execute private.is_matt() (RLS policies need it)');
select is(
  (select proconfig from pg_proc where oid = 'private.is_matt()'::regprocedure),
  ARRAY['search_path=""']::text[],
  'private.is_matt() pins search_path to empty'
);
select is_empty(
  $$select policyname from pg_policies
    where schemaname = 'public' and (coalesce(qual, '') || coalesce(with_check, '')) like '%public.is_matt%'$$,
  'no policy references public.is_matt()'
);
select results_eq(
  $$select count(*)::int from pg_policies
    where schemaname = 'public'
      and tablename in ('editions', 'stories', 'ratings', 'finish_answers')
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%private.is_matt()%'$$,
  ARRAY[8],
  'all 8 policies use private.is_matt()'
);

-- 74..93: NOT NULL hardening, reads_used default, finish_answers.user_id FK
select col_not_null('public'::name, 'editions'::name, 'slot'::name, 'public.editions.slot is NOT NULL');
select col_not_null('public'::name, 'editions'::name, 'style'::name, 'public.editions.style is NOT NULL');
select col_not_null('public'::name, 'editions'::name, 'reads_used'::name, 'public.editions.reads_used is NOT NULL');
select col_not_null('public'::name, 'editions'::name, 'created_at'::name, 'public.editions.created_at is NOT NULL');
select col_not_null('public'::name, 'stories'::name, 'edition_id'::name, 'public.stories.edition_id is NOT NULL');
select col_not_null('public'::name, 'stories'::name, 'section_key'::name, 'public.stories.section_key is NOT NULL');
select col_not_null('public'::name, 'stories'::name, 'story_key'::name, 'public.stories.story_key is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'edition_id'::name, 'public.ratings.edition_id is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'story_key'::name, 'public.ratings.story_key is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'style'::name, 'public.ratings.style is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'vote'::name, 'public.ratings.vote is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'created_at'::name, 'public.ratings.created_at is NOT NULL');
select col_not_null('public'::name, 'ratings'::name, 'updated_at'::name, 'public.ratings.updated_at is NOT NULL');
select col_not_null('public'::name, 'finish_answers'::name, 'edition_id'::name, 'public.finish_answers.edition_id is NOT NULL');
select col_not_null('public'::name, 'finish_answers'::name, 'style'::name, 'public.finish_answers.style is NOT NULL');
select col_not_null('public'::name, 'finish_answers'::name, 'answer'::name, 'public.finish_answers.answer is NOT NULL');
select col_not_null('public'::name, 'finish_answers'::name, 'created_at'::name, 'public.finish_answers.created_at is NOT NULL');
select col_not_null('public'::name, 'finish_answers'::name, 'updated_at'::name, 'public.finish_answers.updated_at is NOT NULL');
select col_default_is('public'::name, 'editions'::name, 'reads_used'::name, '0', 'public.editions.reads_used defaults to 0');
select fk_ok('public', 'finish_answers', 'user_id', 'auth', 'users', 'id', 'finish_answers.user_id references auth.users(id)');

-- 94: anon cannot call the old public.is_matt()
set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
set local "request.jwt.claim.role" = 'anon';
set local "request.jwt.claim.sub" = '';
select throws_ok($$select public.is_matt()$$, '42883', null, 'anon cannot execute public.is_matt() (function absent)');

-- 95..96: authenticated cannot call the old function and, despite schema usage, cannot read the allowlist
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","email":"other@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
set local "request.jwt.claim.email" = 'other@example.com';
select throws_ok($$select public.is_matt()$$, '42883', null, 'authenticated cannot execute public.is_matt() (function absent)');
select throws_ok($$select * from private.allowlist$$, '42501', null, 'authenticated with schema usage still cannot select private.allowlist');

-- 97..111: Matt: story_key format, NOT NULL at write time, updated_at trigger, immutable identity columns
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","email":"Owner@Example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
set local "request.jwt.claim.email" = 'Owner@Example.com';

select throws_ok(
  $$insert into public.ratings (edition_id, story_key, style, vote) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Bad Key!', 'A', 'up')$$,
  '23514', null, 'ratings.story_key must match ^[a-z0-9-]{1,64}$'
);
select throws_ok(
  $$insert into public.ratings (edition_id, style, vote) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 'up')$$,
  '23502', null, 'ratings.story_key cannot be null'
);
select throws_ok(
  $$insert into public.finish_answers (edition_id, style) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A')$$,
  '23502', null, 'finish_answers.answer cannot be null'
);

select lives_ok(
  $$update public.ratings set vote = 'up', updated_at = '2000-01-01' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  'Matt can still change his vote'
);
select results_eq(
  $$select updated_at = now() from public.ratings where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$,
  ARRAY[true],
  'ratings.updated_at is set by the trigger, not by the client'
);
select throws_ok($$update public.ratings set edition_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$, '42501', null, 'rating edition_id cannot change');
select throws_ok($$update public.ratings set story_key = 'other-story' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$, '42501', null, 'rating story_key cannot change');
select throws_ok($$update public.ratings set style = 'B' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$, '42501', null, 'rating style cannot change');
select throws_ok($$update public.ratings set created_at = now() - interval '1 day' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03'$$, '42501', null, 'rating created_at cannot change');

select lives_ok(
  $$update public.finish_answers set answer = 'yes', updated_at = '2000-01-01' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$,
  'Matt can still change his finish answer'
);
select results_eq(
  $$select updated_at = now() from public.finish_answers where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$,
  ARRAY[true],
  'finish_answers.updated_at is set by the trigger, not by the client'
);
select throws_ok($$update public.finish_answers set edition_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$, '42501', null, 'finish_answer edition_id cannot change');
select throws_ok($$update public.finish_answers set style = 'B' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$, '42501', null, 'finish_answer style cannot change');
select throws_ok($$update public.finish_answers set created_at = now() - interval '1 day' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$, '42501', null, 'finish_answer created_at cannot change');
select throws_ok($$update public.finish_answers set user_id = '22222222-2222-4222-8222-222222222222' where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03'$$, '42501', null, 'finish_answer user_id cannot be reassigned');

-- 112..117: X reader allowlist via private.is_reader()
select ok(has_function_privilege('authenticated', 'private.is_reader()', 'execute'), 'authenticated can execute private.is_reader()');
select ok(not has_function_privilege('anon', 'private.is_reader()', 'execute'), 'anon cannot execute private.is_reader()');

reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated","user_metadata":{"provider_id":"4242424242"}}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '33333333-3333-4333-8333-333333333333';

select is(private.is_reader(), true, 'private.is_reader() returns true for allowlisted X provider_id');
select is(private.is_matt(), true, 'private.is_matt() still delegates to is_reader() for X JWT');

reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated","user_metadata":{"provider_id":"9999999999"}}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '44444444-4444-4444-8444-444444444444';

select is(private.is_reader(), false, 'private.is_reader() returns false for non-allowlisted X provider_id');

reset role;
select * from finish();
rollback;
