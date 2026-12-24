# caughtUp

**Self-hosted X reader that turns your follows into a finite, twice-daily newspaper.** Built for the post-Nitter era — official X API, bring your own keys (BYOK), MIT licensed, zero tracking, zero infinite scroll.

Every issue merges multi-source stories into sharp newspaper headlines (not raw tweets), ends with an explicit **“You’re caught up”** finish line, and ships in **four pluggable themes**: Magazine, Broadsheet, Gazette, and Ledger. A short **3-step onboarding wizard** personalizes sections and never-miss handles before your first real edition.

**[Live demo](https://caughtup-eight.vercel.app/demo)** · [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/blagburn/caughtup&env=NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,ALLOWED_EMAIL,APP_ORIGIN,CAUGHTUP_PUBLISH_TOKEN,CAUGHTUP_PUBLISHER_DB_URL&envDescription=Required%20server%20and%20Supabase%20settings%20(see%20README)&project-name=caughtup&repository-name=caughtup)

Self-hostable Next.js reader on Vercel (or any Node host) with Supabase for auth and Postgres. **Magic-link email** is the fastest way in (no X Developer Portal required). **Sign in with X** (read-only OAuth 2.0) is optional step two. Publishing uses a bearer-token API for BYOK cron runners. The app is strictly read-only toward X (no posting APIs).

Feature specs live in [`specs/`](specs/).

## Why BYOK & cost

You own the keys and the bill — the repo maintainer pays **$0** to host your reading habit.

| Piece | Who pays | Typical cost |
| --- | --- | --- |
| **Vercel** hosting | You | $0 on Hobby for a personal reader |
| **Supabase** Auth + Postgres | You | $0 on the Free tier for a single reader |
| **X API** (official, read-only timelines) | You (BYOK) | Pay-per-use on your X developer tier |
| **LLM** (edition JSON generation in the runner) | You (BYOK) | A few dollars to ~$15/mo for a typical personal digest, depending on follow count and model choice |

There is no bundled API proxy and no usage metering in the app — your runner calls X and your LLM provider directly with keys you control.

## Architecture

```text
┌─────────────┐   magic link / X / Google   ┌──────────────┐
│   Browser   │ ◄──────────────────────────► │   Next.js    │
│  (reader)   │     sessions (Supabase SSR)  │  App Router  │
└─────────────┘                              └──────┬───────┘
                                                    │
                    POST /api/editions (bearer)     │  RLS reads/writes
                    GET  /api/config (bearer)       ▼
                                            ┌──────────────┐
                                            │  Supabase    │
                                            │  Auth + DB   │
                                            └──────────────┘
```

- **Auth:** Supabase Auth with PKCE; allowlisted reader via `ALLOWED_EMAIL`, `ALLOWED_X_USER_ID`, and `private.allowlist` / `private.x_reader_allowlist` (see `specs/slice-1-auth.md`, `specs/x-sign-in.md`).
- **Public demo:** `/demo` serves a static sample edition (no sign-in, no database).
- **Themes:** Four newspaper themes from `/settings` or `?theme=` on the demo.
- **Data:** Editions, stories, taste votes, `reader_config`; RLS restricts access to the allowlisted reader.
- **Publish:** `CAUGHTUP_PUBLISH_TOKEN` + `caughtup_publisher` DB role.
- **Edition runner (BYOK):** [`runner/README.md`](runner/README.md) — `npm run generate:edition` or [`.github/workflows/caughtup-edition.yml`](.github/workflows/caughtup-edition.yml) (skips cleanly when secrets are unset).

## Five-minute quickstart

### 1. Magic-link sign-in first (~5 minutes)

1. **Clone and install**

   ```bash
   git clone https://github.com/blagburn/caughtup.git
   cd caughtup
   npm ci
   ```

2. **Supabase**

   - Create a project.
   - Apply migrations: `supabase db push` (files under `supabase/migrations/`).
   - **Auth → URL configuration:** Site URL = your app origin; redirect allow-list includes `{APP_ORIGIN}/auth/callback`.
   - **Auth → Providers → Email:** enable magic link; disable public sign-ups if you only want an allowlisted operator.
   - Insert your email into `private.allowlist` (or rely on `reader@example.com` from `20261221000000_oss_example_allowlist.sql` for a smoke test only).
   - Copy project URL and publishable (anon) key.

3. **Environment** — copy `.env.example` to `.env.local`:

   | Variable | Purpose |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Anon/publishable key |
   | `ALLOWED_EMAIL` | Your magic-link email (must match allowlist) |
   | `APP_ORIGIN` | e.g. `http://localhost:3000` or `https://your-app.vercel.app` |

4. **Run**

   ```bash
   npm run dev
   ```

   Open `/signin`, enter your allowlisted email, click the magic link — or preview `/demo` first with no account.

### 2. Optional — Sign in with X (read-only OAuth 2.0)

1. **Supabase → Auth → Providers → X / Twitter (OAuth 2.0)** — provider key is `x`. Enable **Allow users without an email** if your X account has no email on file.
2. Set `ALLOWED_X_USER_ID` to your numeric X user id and add that id to `private.x_reader_allowlist` (migration `20261222000000_x_reader_allowlist.sql`).
3. Configure the X app with read-only scopes per `specs/x-sign-in.md`.

### 3. Publish editions (BYOK)

Set `CAUGHTUP_PUBLISH_TOKEN` (64 hex chars) and `CAUGHTUP_PUBLISHER_DB_URL` (transaction pooler URL for role `caughtup_publisher`). Run:

```bash
npm run generate:edition -- --dry-run --fixture tests/fixtures/edition-b.json
```

See `runner/README.md` for `runner/setup.json` and GitHub Actions secrets.

## Environment (full list)

| Name | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | Publishable key (never service-role) |
| `ALLOWED_EMAIL` | server | Magic-link allowlist |
| `ALLOWED_X_USER_ID` | server | Optional X user id allowlist |
| `ALLOW_GOOGLE_SIGNIN` | server | `"true"` to show Google (default off) |
| `APP_ORIGIN` | server | Public origin for redirects |
| `CAUGHTUP_PUBLISH_TOKEN` | server | Bearer for `POST /api/editions` |
| `CAUGHTUP_PUBLISHER_DB_URL` | server | Postgres URL for `caughtup_publisher` |

## Checks

```bash
npm run lint
npm run typecheck
npm run test
npm run check:x
npm run build
```

## License

MIT — see [LICENSE](LICENSE) (copyright caughtUp Contributors).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).