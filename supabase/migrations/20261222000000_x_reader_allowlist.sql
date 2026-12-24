-- X reader allowlist: extend private.allowlist with x_user_id and add
-- private.is_reader() (specs/x-sign-in.md). Additive; does not edit prior migrations.

alter table private.allowlist
  add column if not exists x_user_id bigint check (x_user_id is null or x_user_id > 0);

create unique index if not exists allowlist_x_user_id_key
  on private.allowlist (x_user_id)
  where x_user_id is not null;

-- Canonical JWT field for RLS: user_metadata.provider_id (string form of the X numeric id).
create or replace function private.is_reader()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.role() = 'authenticated', false)
    and (
      exists (
        select 1
        from private.allowlist a
        where a.email is not null
          and lower(nullif(auth.jwt() ->> 'email', '')) = a.email
      )
      or exists (
        select 1
        from private.allowlist a
        where a.x_user_id is not null
          and a.x_user_id::text = coalesce(
            auth.jwt() -> 'user_metadata' ->> 'provider_id',
            ''
          )
      )
    );
$$;

revoke all on function private.is_reader() from public;
revoke all on function private.is_reader() from anon, authenticated, service_role;
grant execute on function private.is_reader() to authenticated;

-- is_matt() remains the name policies use; body delegates to is_reader().
create or replace function private.is_matt()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_reader();
$$;