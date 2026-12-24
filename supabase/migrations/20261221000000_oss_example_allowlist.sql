-- Optional example allowlist row for fresh OSS installs (non-destructive).
-- Does not remove or change rows from earlier migrations.

insert into private.allowlist (email)
values ('reader@example.com')
on conflict (email) do nothing;