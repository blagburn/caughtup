-- Reader customization + midday edition slot (specs/reader-customization.md).

-- ---------------------------------------------------------------------------
-- 1. Midday slot on editions (additive)
-- ---------------------------------------------------------------------------
alter table public.editions drop constraint if exists editions_slot_check;
alter table public.editions
  add constraint editions_slot_check check (slot in ('morning', 'midday', 'evening'));

-- ---------------------------------------------------------------------------
-- 2. reader_config singleton
-- ---------------------------------------------------------------------------
create table public.reader_config (
  id text primary key,
  sections jsonb not null,
  never_miss_handles text[] not null default '{}'::text[],
  schedule_slots text[] not null,
  timezone text not null default 'America/Chicago',
  style_mode text not null,
  reading_theme text not null,
  updated_at timestamptz not null default now(),
  constraint reader_config_singleton check (id = 'default'),
  constraint reader_config_style_mode check (style_mode in ('auto', 'original', 'ogilvy')),
  constraint reader_config_reading_theme check (reading_theme in ('system', 'light', 'dark')),
  constraint reader_config_schedule_slots_len check (
    coalesce(array_length(schedule_slots, 1), 0) between 1 and 3
  )
);

alter table public.reader_config enable row level security;
alter table public.reader_config force row level security;

revoke all on table public.reader_config from public;
revoke all on table public.reader_config from anon;
grant select, insert, update on table public.reader_config to authenticated;
grant select on table public.reader_config to caughtup_publisher;

create or replace function public.reader_config_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger reader_config_updated_at
  before update on public.reader_config
  for each row execute function public.reader_config_set_updated_at();

drop policy if exists reader_config_select_reader on public.reader_config;
create policy reader_config_select_reader on public.reader_config
  for select to authenticated
  using ((select private.is_reader()));

drop policy if exists reader_config_insert_reader on public.reader_config;
create policy reader_config_insert_reader on public.reader_config
  for insert to authenticated
  with check ((select private.is_reader()) and id = 'default');

drop policy if exists reader_config_update_reader on public.reader_config;
create policy reader_config_update_reader on public.reader_config
  for update to authenticated
  using ((select private.is_reader()) and id = 'default')
  with check ((select private.is_reader()) and id = 'default');

drop policy if exists reader_config_select_publisher on public.reader_config;
create policy reader_config_select_publisher on public.reader_config
  for select to caughtup_publisher
  using (true);

insert into public.reader_config (
  id,
  sections,
  never_miss_handles,
  schedule_slots,
  timezone,
  style_mode,
  reading_theme
)
values (
  'default',
  '[
    {"id":"front","label":"Front Page","enabled":true,"xHandles":[],"storyCap":5},
    {"id":"ai","label":"AI & Tech","enabled":true,"xHandles":[],"storyCap":4},
    {"id":"baseball","label":"Baseball","enabled":true,"xHandles":[],"storyCap":4},
    {"id":"faith","label":"Faith","enabled":true,"xHandles":[],"storyCap":4},
    {"id":"markets","label":"Markets","enabled":true,"xHandles":[],"storyCap":4},
    {"id":"people","label":"Your People","enabled":true,"xHandles":[],"storyCap":4}
  ]'::jsonb,
  '{}'::text[],
  array['morning', 'evening']::text[],
  'America/Chicago',
  'auto',
  'system'
)
on conflict (id) do nothing;