-- Slice 1 schema: Matt-only allowlist, editions/stories (read-only to Matt),
-- ratings/finish_answers (Matt's own rows), RLS everywhere, immutable editions.
-- Spec: specs/slice-1-auth.md "Database". Safe to re-run on the same database.

-- ---------------------------------------------------------------------------
-- private schema + allowlist (not exposed through the Data API)
-- ---------------------------------------------------------------------------
create schema if not exists private;

revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

create table if not exists private.allowlist (
  email text primary key check (email = lower(email))
);

revoke all on table private.allowlist from public;
revoke all on table private.allowlist from anon, authenticated;
alter table private.allowlist enable row level security;

insert into private.allowlist (email)
values ('owner@example.com')
on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- public.is_matt(): true iff the caller is an authenticated user whose JWT
-- email (lowercased) is on the allowlist.
-- ---------------------------------------------------------------------------
create or replace function public.is_matt()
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

revoke all on function public.is_matt() from public;
grant execute on function public.is_matt() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.editions (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  slot text check (slot in ('morning', 'evening')),
  style text check (style in ('A', 'B')),
  published_at timestamptz not null,
  next_edition_at timestamptz not null,
  payload jsonb not null,
  reads_used int check (reads_used between 0 and 60),
  created_at timestamptz default now(),
  unique (date, slot)
);

create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid references public.editions (id) on delete restrict,
  section_key text check (section_key in ('front', 'ai', 'baseball', 'faith', 'markets', 'people')),
  story_key text check (story_key ~ '^[a-z0-9-]{1,64}$'),
  position int not null,
  unique (edition_id, section_key, story_key)
);

create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id),
  edition_id uuid references public.editions (id),
  story_key text,
  style text check (style in ('A', 'B')),
  vote text check (vote in ('up', 'down')),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (user_id, edition_id, story_key)
);

create table if not exists public.finish_answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  edition_id uuid references public.editions (id),
  style text check (style in ('A', 'B')),
  answer text check (answer in ('yes', 'not_quite')),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (user_id, edition_id)
);

-- ---------------------------------------------------------------------------
-- RLS: enabled and forced on all four tables (deny unless a policy allows).
-- ---------------------------------------------------------------------------
alter table public.editions enable row level security;
alter table public.editions force row level security;
alter table public.stories enable row level security;
alter table public.stories force row level security;
alter table public.ratings enable row level security;
alter table public.ratings force row level security;
alter table public.finish_answers enable row level security;
alter table public.finish_answers force row level security;

-- ---------------------------------------------------------------------------
-- Grants: revoke everything from anon/authenticated, then grant the minimum.
-- service_role (slice 2 publisher) inserts editions/stories; the trigger below
-- still blocks it from updating or deleting them.
-- ---------------------------------------------------------------------------
revoke all on table public.editions, public.stories, public.ratings, public.finish_answers from public;
revoke all on table public.editions, public.stories, public.ratings, public.finish_answers from anon, authenticated;

grant select on table public.editions, public.stories to authenticated;
grant select, insert, update on table public.ratings, public.finish_answers to authenticated;

grant select, insert on table public.editions, public.stories to service_role;

-- ---------------------------------------------------------------------------
-- Policies (authenticated only; anon has no grants at all).
-- ---------------------------------------------------------------------------
drop policy if exists editions_select_matt on public.editions;
create policy editions_select_matt on public.editions
  for select to authenticated
  using ((select public.is_matt()));

drop policy if exists stories_select_matt on public.stories;
create policy stories_select_matt on public.stories
  for select to authenticated
  using ((select public.is_matt()));

drop policy if exists ratings_select_own on public.ratings;
create policy ratings_select_own on public.ratings
  for select to authenticated
  using ((select public.is_matt()) and user_id = (select auth.uid()));

drop policy if exists ratings_insert_own on public.ratings;
create policy ratings_insert_own on public.ratings
  for insert to authenticated
  with check ((select public.is_matt()) and user_id = (select auth.uid()));

drop policy if exists ratings_update_own on public.ratings;
create policy ratings_update_own on public.ratings
  for update to authenticated
  using ((select public.is_matt()) and user_id = (select auth.uid()))
  with check ((select public.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_select_own on public.finish_answers;
create policy finish_answers_select_own on public.finish_answers
  for select to authenticated
  using ((select public.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_insert_own on public.finish_answers;
create policy finish_answers_insert_own on public.finish_answers
  for insert to authenticated
  with check ((select public.is_matt()) and user_id = (select auth.uid()));

drop policy if exists finish_answers_update_own on public.finish_answers;
create policy finish_answers_update_own on public.finish_answers
  for update to authenticated
  using ((select public.is_matt()) and user_id = (select auth.uid()))
  with check ((select public.is_matt()) and user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Immutability: published editions and their stories never change, for every
-- role including service_role. Statement-level, so it fires even when no row
-- matches; TRUNCATE is blocked too.
-- ---------------------------------------------------------------------------
create or replace function private.forbid_edition_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% on %.% is not allowed: editions and stories are immutable',
    tg_op, tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

revoke all on function private.forbid_edition_mutation() from public;

drop trigger if exists editions_immutable on public.editions;
create trigger editions_immutable
  before update or delete or truncate on public.editions
  for each statement execute function private.forbid_edition_mutation();

drop trigger if exists stories_immutable on public.stories;
create trigger stories_immutable
  before update or delete or truncate on public.stories
  for each statement execute function private.forbid_edition_mutation();
