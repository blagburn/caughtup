-- Reader personalization (muted topics, editor's note) + expanded newspaper themes.
-- Idempotent; safe before/after merge on production.

alter table public.reader_config
  add column if not exists muted_topics text[] not null default '{}'::text[];

alter table public.reader_config
  add column if not exists editors_note text not null default '';

alter table public.reader_config drop constraint if exists reader_config_style_mode;

alter table public.reader_config
  add constraint reader_config_style_mode check (
    style_mode in (
      'auto',
      'magazine',
      'broadsheet',
      'gazette',
      'ledger',
      'original',
      'ogilvy',
      'a',
      'b'
    )
  );

update public.reader_config
set style_mode = case style_mode
  when 'original' then 'magazine'
  when 'ogilvy' then 'gazette'
  when 'a' then 'magazine'
  when 'b' then 'gazette'
  else style_mode
end
where style_mode in ('original', 'ogilvy', 'a', 'b');