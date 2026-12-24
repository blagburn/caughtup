-- Taste taps: Matt's "more like this" / "less like this" votes on stories.
-- Spec: specs/taste-taps.md. Runs after 20261121000000_slice2_publisher.sql.
--
-- Runs in CI (supabase test db). NOT applied to the hosted project until
-- Security reviews this exact SQL and Matt gives a separate OK.
--
-- What it does
-- 1. public.taste_votes: one row per (user, edition, story). The row holds only
--    the story's identity and the vote. Context (date, slot, kicker, headline,
--    source handles) is read by joining the immutable edition, so it can never
--    drift or be forged by the client.
-- 2. A composite FK to public.stories guarantees every vote points at a story
--    that was really published in that edition, in that section.
-- 3. RLS enabled + forced. Matt (private.is_matt()) may select, insert, update
--    and delete only his own rows. anon gets nothing.
-- 4. Updates may change only `vote`; updated_at is set by trigger.
-- 5. caughtup_publisher (the role behind CAUGHTUP_PUBLISHER_DB_URL, used by
--    GET /api/taste) gets column-level SELECT on everything except user_id.
--    No insert/update/delete. No change to its other grants.
-- 6. No data is written. No existing table, policy, role or grant changes.
--    public.ratings (slice 1, unused) is left as is.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Table
-- ---------------------------------------------------------------------------
create table if not exists public.taste_votes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id),
  edition_id uuid not null,
  section_key text not null
    check (section_key in ('front', 'ai', 'baseball', 'faith', 'markets', 'people')),
  story_key text not null
    check (story_key ~ '^[a-z0-9-]{1,64}$'),
  vote text not null
    check (vote in ('more', 'less')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint taste_votes_one_per_story unique (user_id, edition_id, story_key),
  constraint taste_votes_story_fkey
    foreign key (edition_id, section_key, story_key)
    references public.stories (edition_id, section_key, story_key)
    on delete restrict
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- The unique constraint already indexes (user_id, edition_id, story_key):
-- that serves the edition page ("my votes on this edition") and the upsert.
-- The FK needs its own index on the referencing columns.
-- The taste summary reads recent votes by time.
-- ---------------------------------------------------------------------------
create index if not exists taste_votes_story_idx
  on public.taste_votes (edition_id, section_key, story_key);

create index if not exists taste_votes_updated_at_idx
  on public.taste_votes (updated_at desc);

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------
alter table public.taste_votes enable row level security;
alter table public.taste_votes force row level security;

-- ---------------------------------------------------------------------------
-- 4. Grants: revoke everything, then grant the minimum.
-- ---------------------------------------------------------------------------
revoke all on table public.taste_votes from public;
revoke all on table public.taste_votes from anon, authenticated, service_role;

grant select, insert, update, delete on table public.taste_votes to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'caughtup_publisher') then
    execute 'revoke all on table public.taste_votes from caughtup_publisher';
    execute 'grant select (id, edition_id, section_key, story_key, vote, created_at, updated_at)'
         || ' on table public.taste_votes to caughtup_publisher';
  else
    raise exception 'caughtup_publisher role missing; run the slice 2 migration first';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Policies
-- ---------------------------------------------------------------------------
drop policy if exists taste_votes_select_own on public.taste_votes;
create policy taste_votes_select_own on public.taste_votes
  for select to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists taste_votes_insert_own on public.taste_votes;
create policy taste_votes_insert_own on public.taste_votes
  for insert to authenticated
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists taste_votes_update_own on public.taste_votes;
create policy taste_votes_update_own on public.taste_votes
  for update to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()))
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists taste_votes_delete_own on public.taste_votes;
create policy taste_votes_delete_own on public.taste_votes
  for delete to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()));

-- Read-only summary for GET /api/taste. Only Matt can write rows (policies
-- above), so every row is Matt's; user_id is not even readable by this role.
drop policy if exists taste_votes_publisher_select on public.taste_votes;
create policy taste_votes_publisher_select on public.taste_votes
  for select to caughtup_publisher
  using (true);

-- ---------------------------------------------------------------------------
-- 6. Update guard: only `vote` may change; updated_at is maintained here.
-- Same pattern and error code as private.ratings_before_update().
-- ---------------------------------------------------------------------------
create or replace function private.taste_votes_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.edition_id is distinct from old.edition_id
    or new.section_key is distinct from old.section_key
    or new.story_key is distinct from old.story_key
    or new.created_at is distinct from old.created_at
  then
    raise exception 'taste_votes: only vote can be changed'
      using errcode = 'insufficient_privilege';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.taste_votes_before_update() from public;
revoke all on function private.taste_votes_before_update() from anon, authenticated;

drop trigger if exists taste_votes_before_update on public.taste_votes;
create trigger taste_votes_before_update
  before update on public.taste_votes
  for each row execute function private.taste_votes_before_update();

-- Inserts: created_at / updated_at always come from the server clock.
create or replace function private.taste_votes_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.taste_votes_before_insert() from public;
revoke all on function private.taste_votes_before_insert() from anon, authenticated;

drop trigger if exists taste_votes_before_insert on public.taste_votes;
create trigger taste_votes_before_insert
  before insert on public.taste_votes
  for each row execute function private.taste_votes_before_insert();
