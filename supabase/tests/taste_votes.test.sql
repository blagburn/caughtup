-- Taste taps pgTAP acceptance tests (specs/taste-taps.md, D1-D14)
begin;

create extension if not exists pgtap;
set local search_path = public, extensions;

select plan(65);

-- Seed fixture users in auth.users and ensure Matt is in private.allowlist (rolled back at end)
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'owner@example.com', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'other@example.com', now(), now())
on conflict (id) do nothing;

insert into private.allowlist (email)
values ('owner@example.com')
on conflict (email) do nothing;

-- Seed fixture edition and stories for FK checks
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
set local "request.jwt.claim.role" = 'service_role';
set local "request.jwt.claim.sub" = '';

insert into public.editions (id, date, slot, style, published_at, next_edition_at, payload, reads_used)
values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
  '2026-11-24',
  'morning',
  'B',
  now(),
  now() + interval '12 hours',
  $${
    "schemaVersion": 1,
    "date": "2026-11-24",
    "slot": "morning",
    "sections": [
      {
        "key": "front",
        "title": "Front Page",
        "stories": [
          {
            "key": "lead-story",
            "kicker": "Markets",
            "headline": "Lead headline",
            "sources": [{"handle": "@poteto", "href": "https://x.com/poteto/status/1", "title": "Post", "postedAt": "2026-11-24T12:00:00Z"}]
          }
        ]
      },
      {
        "key": "ai",
        "title": "AI & Tech",
        "stories": [
          {
            "key": "ai-story",
            "kicker": "Tools",
            "headline": "AI headline",
            "sources": [{"handle": "@cursor_ai", "href": "https://x.com/cursor_ai/status/2", "title": "Post", "postedAt": "2026-11-24T12:00:00Z"}]
          }
        ]
      }
    ]
  }$$::jsonb,
  10
);

insert into public.stories (id, edition_id, section_key, story_key, position)
values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'front', 'lead-story', 0),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb12', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'ai-story', 0);

reset role;

-- 1..2: D1 - RLS enabled and forced on public.taste_votes
select has_table('public'::name, 'taste_votes'::name, 'D1: public.taste_votes exists');
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.taste_votes'::regclass),
  'D1: RLS enabled and forced on public.taste_votes'
);

-- 3..10: D2 - anon has no privileges at all (select/insert/update/delete denied)
select ok(not has_table_privilege('anon', 'public.taste_votes', 'select'), 'D2: anon has no SELECT privilege on taste_votes');
select ok(not has_table_privilege('anon', 'public.taste_votes', 'insert'), 'D2: anon has no INSERT privilege on taste_votes');
select ok(not has_table_privilege('anon', 'public.taste_votes', 'update'), 'D2: anon has no UPDATE privilege on taste_votes');
select ok(not has_table_privilege('anon', 'public.taste_votes', 'delete'), 'D2: anon has no DELETE privilege on taste_votes');

set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
set local "request.jwt.claim.role" = 'anon';
set local "request.jwt.claim.sub" = '';

select throws_ok($$select * from public.taste_votes$$, '42501', null, 'D2: anon cannot select taste_votes');
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'front', 'lead-story', 'more')$$,
  '42501', null, 'D2: anon cannot insert taste_votes'
);
select throws_ok($$update public.taste_votes set vote = 'less'$$, '42501', null, 'D2: anon cannot update taste_votes');
select throws_ok($$delete from public.taste_votes$$, '42501', null, 'D2: anon cannot delete taste_votes');

reset role;

-- 11..15: D12 - service_role has no privileges on public.taste_votes
select ok(not has_table_privilege('service_role', 'public.taste_votes', 'select'), 'D12: service_role has no SELECT on taste_votes');
select ok(not has_table_privilege('service_role', 'public.taste_votes', 'insert'), 'D12: service_role has no INSERT on taste_votes');
select ok(not has_table_privilege('service_role', 'public.taste_votes', 'update'), 'D12: service_role has no UPDATE on taste_votes');
select ok(not has_table_privilege('service_role', 'public.taste_votes', 'delete'), 'D12: service_role has no DELETE on taste_votes');
select ok(not has_table_privilege('service_role', 'public.taste_votes', 'truncate'), 'D12: service_role has no TRUNCATE on taste_votes');

-- 16..39: Authenticated Matt (mixed-case JWT email) tests D3, D10, D4, D6, D7, D8, D9
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","email":"Owner@Example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
set local "request.jwt.claim.email" = 'Owner@Example.com';

-- 16..21: D3 - Matt can insert, read, update vote, and delete his own row
select lives_ok(
  $$insert into public.taste_votes (id, edition_id, section_key, story_key, vote)
    values ('eeeeeeee-1111-4111-8111-111111111101', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'front', 'lead-story', 'more')$$,
  'D3: Matt can insert his own taste vote'
);
select results_eq(
  $$select vote from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111101'$$,
  ARRAY['more'::text],
  'D3: Matt can read his own taste vote'
);
select lives_ok(
  $$update public.taste_votes set vote = 'less' where id = 'eeeeeeee-1111-4111-8111-111111111101'$$,
  'D3: Matt can update vote on his own row'
);
select results_eq(
  $$select vote from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111101'$$,
  ARRAY['less'::text],
  'D3: Matt vote update persisted'
);
select lives_ok(
  $$delete from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111101'$$,
  'D3: Matt can delete his own taste vote'
);
select is_empty(
  $$select id from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111101'$$,
  'D3: Matt deleted row is gone'
);

-- 22..23: D10 - Client-supplied created_at/updated_at on insert are overwritten with now()
select lives_ok(
  $$insert into public.taste_votes (id, edition_id, section_key, story_key, vote, created_at, updated_at)
    values ('eeeeeeee-1111-4111-8111-111111111102', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'front', 'lead-story', 'more', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z')$$,
  'D10: insert with client-supplied timestamps succeeds'
);
select results_eq(
  $$select created_at = now() and updated_at = now() from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  ARRAY[true],
  'D10: client-supplied created_at and updated_at are overwritten with now()'
);

-- 24: D4 - Matt cannot insert with another user_id (RLS violation)
select throws_ok(
  $$insert into public.taste_votes (user_id, edition_id, section_key, story_key, vote)
    values ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'ai-story', 'more')$$,
  '42501', null, 'D4: Matt cannot insert with another user_id'
);

-- 25..28: D6 - vote outside more/less, bad section_key, bad story_key (incl. SQLi) rejected by checks
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'ai-story', 'up')$$,
  '23514', null, 'D6: vote outside more/less is rejected by check constraint'
);
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'sports', 'ai-story', 'more')$$,
  '23514', null, 'D6: bad section_key is rejected by check constraint'
);
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'Bad_Key!', 'more')$$,
  '23514', null, 'D6: bad story_key with uppercase or punctuation is rejected by check constraint'
);
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 's1''; drop table x;--', 'more')$$,
  '23514', null, 'D6: SQL-injection story_key is rejected by check constraint'
);

-- 29..30: D7 - Vote for story_key/section_key not in public.stories for that edition violates FK
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'nonexistent-story', 'more')$$,
  '23503', null, 'D7: vote for missing story_key raises FK violation'
);
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'markets', 'ai-story', 'more')$$,
  '23503', null, 'D7: vote for mismatched section_key raises composite FK violation'
);

-- 31: D8 - Second vote for same (user, edition, story) without upsert raises unique violation
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'front', 'lead-story', 'less')$$,
  '23505', null, 'D8: duplicate vote for same (user, edition, story) raises unique violation'
);

-- 32..39: D9 - Update of any column except vote raises 42501; updated_at maintained on update
select throws_ok(
  $$update public.taste_votes set id = 'eeeeeeee-1111-4111-8111-111111111199' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating id raises 42501'
);
select throws_ok(
  $$update public.taste_votes set user_id = '22222222-2222-4222-8222-222222222222' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating user_id raises 42501'
);
select throws_ok(
  $$update public.taste_votes set edition_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating edition_id raises 42501'
);
select throws_ok(
  $$update public.taste_votes set section_key = 'ai' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating section_key raises 42501'
);
select throws_ok(
  $$update public.taste_votes set story_key = 'ai-story' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating story_key raises 42501'
);
select throws_ok(
  $$update public.taste_votes set created_at = now() - interval '1 day' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  '42501', null, 'D9: updating created_at raises 42501'
);
select lives_ok(
  $$update public.taste_votes set vote = 'less', updated_at = '2000-01-01T00:00:00Z' where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  'D9: updating vote succeeds and ignores client-supplied updated_at'
);
select results_eq(
  $$select updated_at = now() from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  ARRAY[true],
  'D9: updated_at is maintained by trigger on update'
);

-- 40..43: D5 - Another authenticated user sees 0 rows, cannot insert, update/delete affect 0 rows
reset role;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","email":"other@example.com"}';
set local "request.jwt.claim.role" = 'authenticated';
set local "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
set local "request.jwt.claim.email" = 'other@example.com';

select is_empty(
  $$select id from public.taste_votes$$,
  'D5: another authenticated user sees 0 rows'
);
select throws_ok(
  $$insert into public.taste_votes (user_id, edition_id, section_key, story_key, vote)
    values ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'ai-story', 'more')$$,
  '42501', null, 'D5: another authenticated user cannot insert'
);
select results_eq(
  $$with u as (update public.taste_votes set vote = 'more' returning id) select count(*)::int from u$$,
  ARRAY[0],
  'D5: another authenticated user update affects 0 rows'
);
select results_eq(
  $$with d as (delete from public.taste_votes returning id) select count(*)::int from d$$,
  ARRAY[0],
  'D5: another authenticated user delete affects 0 rows'
);

reset role;

-- 44..63: D11 - caughtup_publisher column-level SELECT (except user_id) and no writes
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'id', 'select'), 'D11: caughtup_publisher can SELECT id');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'edition_id', 'select'), 'D11: caughtup_publisher can SELECT edition_id');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'section_key', 'select'), 'D11: caughtup_publisher can SELECT section_key');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'story_key', 'select'), 'D11: caughtup_publisher can SELECT story_key');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'vote', 'select'), 'D11: caughtup_publisher can SELECT vote');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'created_at', 'select'), 'D11: caughtup_publisher can SELECT created_at');
select ok(has_column_privilege('caughtup_publisher', 'public.taste_votes', 'updated_at', 'select'), 'D11: caughtup_publisher can SELECT updated_at');
select ok(not has_column_privilege('caughtup_publisher', 'public.taste_votes', 'user_id', 'select'), 'D11: caughtup_publisher has no SELECT on user_id');
select ok(not has_table_privilege('caughtup_publisher', 'public.taste_votes', 'insert'), 'D11: caughtup_publisher has no INSERT on taste_votes');
select ok(not has_table_privilege('caughtup_publisher', 'public.taste_votes', 'update'), 'D11: caughtup_publisher has no UPDATE on taste_votes');
select ok(not has_table_privilege('caughtup_publisher', 'public.taste_votes', 'delete'), 'D11: caughtup_publisher has no DELETE on taste_votes');
select ok(not has_table_privilege('caughtup_publisher', 'public.taste_votes', 'truncate'), 'D11: caughtup_publisher has no TRUNCATE on taste_votes');

-- Test-only grant so pgTAP helpers in extensions schema resolve after SET ROLE (rolled back at end)
grant usage on schema extensions to caughtup_publisher;
set local role caughtup_publisher;

select results_eq(
  $$select section_key, story_key, vote from public.taste_votes where id = 'eeeeeeee-1111-4111-8111-111111111102'$$,
  $$values ('front'::text, 'lead-story'::text, 'less'::text)$$,
  'D11: caughtup_publisher can SELECT allowed columns from taste_votes'
);
select throws_ok(
  $$select user_id from public.taste_votes$$,
  '42501', null, 'D11: caughtup_publisher SELECT user_id denied with 42501'
);
select throws_ok(
  $$select * from public.taste_votes$$,
  '42501', null, 'D11: caughtup_publisher SELECT * denied because user_id is excluded'
);
select throws_ok(
  $$insert into public.taste_votes (edition_id, section_key, story_key, vote)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'ai', 'ai-story', 'more')$$,
  '42501', null, 'D11: caughtup_publisher cannot insert taste_votes'
);
select throws_ok(
  $$update public.taste_votes set vote = 'more'$$,
  '42501', null, 'D11: caughtup_publisher cannot update taste_votes'
);
select throws_ok(
  $$delete from public.taste_votes$$,
  '42501', null, 'D11: caughtup_publisher cannot delete taste_votes'
);
select throws_ok(
  $$truncate public.taste_votes$$,
  '42501', null, 'D11: caughtup_publisher cannot truncate taste_votes'
);
select results_eq(
  $$select v.vote, v.section_key, v.story_key, e.date::text as date, e.slot,
           st.story ->> 'kicker' as kicker, st.story ->> 'headline' as headline
    from public.taste_votes v
    join public.editions e on e.id = v.edition_id
    left join lateral (
      select s as story
      from jsonb_array_elements(e.payload -> 'sections') sec, jsonb_array_elements(sec -> 'stories') s
      where sec ->> 'key' = v.section_key and s ->> 'key' = v.story_key
      limit 1
    ) st on true
    where v.updated_at >= now() - make_interval(days => 30)
    order by v.updated_at desc, v.story_key
    limit 500$$,
  $$values ('less'::text, 'front'::text, 'lead-story'::text, '2026-11-24'::text, 'morning'::text, 'Markets'::text, 'Lead headline'::text)$$,
  'D11: caughtup_publisher can run the taste summary lateral join query'
);

reset role;

-- 64: D13 - Existing publisher.test.sql and rls.test.sql stay green. rls.test.sql is unchanged;
--     publisher.test.sql has one adjustment (test 57's truncate also names public.taste_votes,
--     required by the new FK; intent unchanged).
select ok(
  not has_table_privilege('caughtup_publisher', 'public.ratings', 'select'),
  'D13: existing caughtup_publisher lockout on public.ratings is untouched'
);

-- 65: D14 - Migration DDL re-runs cleanly (idempotent)
select lives_ok(
  $$
    create table if not exists public.taste_votes (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null default auth.uid() references auth.users (id),
      edition_id uuid not null,
      section_key text not null check (section_key in ('front', 'ai', 'baseball', 'faith', 'markets', 'people')),
      story_key text not null check (story_key ~ '^[a-z0-9-]{1,64}$'),
      vote text not null check (vote in ('more', 'less')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint taste_votes_one_per_story unique (user_id, edition_id, story_key),
      constraint taste_votes_story_fkey
        foreign key (edition_id, section_key, story_key)
        references public.stories (edition_id, section_key, story_key)
        on delete restrict
    );
    create index if not exists taste_votes_story_idx on public.taste_votes (edition_id, section_key, story_key);
    create index if not exists taste_votes_updated_at_idx on public.taste_votes (updated_at desc);
    alter table public.taste_votes enable row level security;
    alter table public.taste_votes force row level security;
    revoke all on table public.taste_votes from public;
    revoke all on table public.taste_votes from anon, authenticated, service_role;
    grant select, insert, update, delete on table public.taste_votes to authenticated;
    revoke all on table public.taste_votes from caughtup_publisher;
    grant select (id, edition_id, section_key, story_key, vote, created_at, updated_at) on table public.taste_votes to caughtup_publisher;
    drop policy if exists taste_votes_select_own on public.taste_votes;
    create policy taste_votes_select_own on public.taste_votes for select to authenticated using ((select private.is_matt()) and user_id = (select auth.uid()));
    drop policy if exists taste_votes_insert_own on public.taste_votes;
    create policy taste_votes_insert_own on public.taste_votes for insert to authenticated with check ((select private.is_matt()) and user_id = (select auth.uid()));
    drop policy if exists taste_votes_update_own on public.taste_votes;
    create policy taste_votes_update_own on public.taste_votes for update to authenticated using ((select private.is_matt()) and user_id = (select auth.uid())) with check ((select private.is_matt()) and user_id = (select auth.uid()));
    drop policy if exists taste_votes_delete_own on public.taste_votes;
    create policy taste_votes_delete_own on public.taste_votes for delete to authenticated using ((select private.is_matt()) and user_id = (select auth.uid()));
    drop policy if exists taste_votes_publisher_select on public.taste_votes;
    create policy taste_votes_publisher_select on public.taste_votes for select to caughtup_publisher using (true);
    drop trigger if exists taste_votes_before_update on public.taste_votes;
    create trigger taste_votes_before_update before update on public.taste_votes for each row execute function private.taste_votes_before_update();
    drop trigger if exists taste_votes_before_insert on public.taste_votes;
    create trigger taste_votes_before_insert before insert on public.taste_votes for each row execute function private.taste_votes_before_insert();
  $$,
  'D14: taste_votes migration DDL re-runs cleanly (idempotent)'
);

select * from finish();
rollback;
