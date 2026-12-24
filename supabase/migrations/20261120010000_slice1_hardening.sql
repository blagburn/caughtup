-- Slice 1 hardening (fix round 1). Runs after 20261120000000_slice1_schema.sql,
-- which is already applied to the hosted project and is not edited.
--
-- Safe on a fresh database and on the hosted one (all four tables are empty
-- there), and safe to re-run. No data is updated: editions/stories carry a
-- statement-level immutability trigger, and an unexpected NULL should fail
-- this migration loudly rather than be backfilled silently.
--
-- 1. NOT NULL on columns the spec treats as required.
-- 2. finish_answers.user_id -> auth.users(id); ratings.story_key format check.
-- 3. ratings / finish_answers: updated_at maintained by trigger; identity
--    columns (user_id, edition_id, story_key, style, created_at) immutable.
-- 4. is_matt() moves from public (callable via /rest/v1/rpc by anon and
--    authenticated) to the unexposed private schema; policies follow it.

-- ---------------------------------------------------------------------------
-- 1. NOT NULL hardening
-- ---------------------------------------------------------------------------
alter table public.editions
  alter column slot set not null,
  alter column style set not null,
  alter column reads_used set default 0,
  alter column reads_used set not null,
  alter column created_at set not null;

alter table public.stories
  alter column edition_id set not null,
  alter column section_key set not null,
  alter column story_key set not null;

alter table public.ratings
  alter column edition_id set not null,
  alter column story_key set not null,
  alter column style set not null,
  alter column vote set not null,
  alter column created_at set not null,
  alter column updated_at set not null;

alter table public.finish_answers
  alter column edition_id set not null,
  alter column style set not null,
  alter column answer set not null,
  alter column created_at set not null,
  alter column updated_at set not null;

-- ---------------------------------------------------------------------------
-- 2. Missing constraints
-- ---------------------------------------------------------------------------
alter table public.finish_answers
  drop constraint if exists finish_answers_user_id_fkey;
alter table public.finish_answers
  add constraint finish_answers_user_id_fkey
  foreign key (user_id) references auth.users (id);

alter table public.ratings
  drop constraint if exists ratings_story_key_check;
alter table public.ratings
  add constraint ratings_story_key_check
  check (story_key ~ '^[a-z0-9-]{1,64}$');

-- ---------------------------------------------------------------------------
-- 3. Update guards: only the answer itself may change; updated_at is set here.
-- Raised as insufficient_privilege (42501), the same code RLS uses.
-- ---------------------------------------------------------------------------
create or replace function private.ratings_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id
    or new.edition_id is distinct from old.edition_id
    or new.story_key is distinct from old.story_key
    or new.style is distinct from old.style
    or new.created_at is distinct from old.created_at
  then
    raise exception 'ratings: user_id, edition_id, story_key, style and created_at cannot be changed'
      using errcode = 'insufficient_privilege';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.finish_answers_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id
    or new.edition_id is distinct from old.edition_id
    or new.style is distinct from old.style
    or new.created_at is distinct from old.created_at
  then
    raise exception 'finish_answers: user_id, edition_id, style and created_at cannot be changed'
      using errcode = 'insufficient_privilege';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.ratings_before_update() from public;
revoke all on function private.ratings_before_update() from anon, authenticated;
revoke all on function private.finish_answers_before_update() from public;
revoke all on function private.finish_answers_before_update() from anon, authenticated;

drop trigger if exists ratings_before_update on public.ratings;
create trigger ratings_before_update
  before update on public.ratings
  for each row execute function private.ratings_before_update();

drop trigger if exists finish_answers_before_update on public.finish_answers;
create trigger finish_answers_before_update
  before update on public.finish_answers
  for each row execute function private.finish_answers_before_update();

-- ---------------------------------------------------------------------------
-- 4. private.is_matt(): same body as the old public.is_matt(). The private
-- schema is not exposed through the Data API, so it cannot be called via
-- /rest/v1/rpc. Policies run as the querying role, so authenticated needs
-- USAGE on the schema and EXECUTE on this one function; it still has no
-- privileges on private.allowlist. anon gets nothing.
-- ---------------------------------------------------------------------------
create or replace function private.is_matt()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.role() = 'authenticated', false)
    and exists (
      select 1
      from private.allowlist a
      where a.email = lower(auth.jwt() ->> 'email')
    );
$$;

revoke all on function private.is_matt() from public;
revoke all on function private.is_matt() from anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.is_matt() to authenticated;

drop policy if exists editions_select_matt on public.editions;
create policy editions_select_matt on public.editions
  for select to authenticated
  using ((select private.is_matt()));

drop policy if exists stories_select_matt on public.stories;
create policy stories_select_matt on public.stories
  for select to authenticated
  using ((select private.is_matt()));

drop policy if exists ratings_select_own on public.ratings;
create policy ratings_select_own on public.ratings
  for select to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists ratings_insert_own on public.ratings;
create policy ratings_insert_own on public.ratings
  for insert to authenticated
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists ratings_update_own on public.ratings;
create policy ratings_update_own on public.ratings
  for update to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()))
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_select_own on public.finish_answers;
create policy finish_answers_select_own on public.finish_answers
  for select to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_insert_own on public.finish_answers;
create policy finish_answers_insert_own on public.finish_answers
  for insert to authenticated
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_update_own on public.finish_answers;
create policy finish_answers_update_own on public.finish_answers
  for update to authenticated
  using ((select private.is_matt()) and user_id = (select auth.uid()))
  with check ((select private.is_matt()) and user_id = (select auth.uid()));

-- Nothing references the public function any more.
drop function if exists public.is_matt();
