<div align="center">

# caughtUp

**Self-hosted X reader that turns your follows into a finite, twice-daily newspaper.**  
Built for the post-Nitter era — official X API, BYOK, strictly read-only.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth%20%2B%20Postgres-3ecf8e?logo=supabase)](https://supabase.com/)
[![BYOK · Read-Only X](https://img.shields.io/badge/BYOK-%C2%B7%20Read--Only%20X-111?labelColor=f5f5f5)](specs/)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-caughtup--eight.vercel.app-1d9bf0)](https://caughtup-eight.vercel.app/demo)

**[Live Demo](https://caughtup-eight.vercel.app/demo)** · [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/blagburn/caughtup&env=NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,ALLOWED_EMAIL,APP_ORIGIN,CAUGHTUP_PUBLISH_TOKEN,CAUGHTUP_PUBLISHER_DB_URL&envDescription=Required%20server%20and%20Supabase%20settings%20(see%20README)&project-name=caughtup&repository-name=caughtup) · **[Quickstart](#5-minute-quickstart)** · **[Runner Docs](runner/README.md)**

[![caughtUp Magazine theme — live demo edition](docs/images/hero-magazine.png)](https://caughtup-eight.vercel.app/demo)

</div>

## Why caughtUp

- **Every issue ends** — Twice-daily editions (Morning & Evening, optional Midday) with 3–5 stories per section, closing on an explicit *“You’re caught up”* finish line.
- **Stories, not raw tweets** — Merges multi-source posts into headlines, short summaries, linked `x.com` sources, and a one-line *“why this is here”*.
- **Strictly read-only** — Never posts, likes, shares, follows, or DMs — enforced by automated CI checks (`npm run check:x`).
- **100% self-hosted & BYOK** — Your Vercel, your Supabase, your X & LLM keys. Zero tracking, zero telemetry, $0 cost to the maintainer.

## Four newspaper themes

Pick a look in the **[3-step `/onboarding` wizard](https://caughtup-eight.vercel.app/onboarding)** or switch anytime in **`/settings`**. The public **`/demo`** page mirrors the same four themes via `?theme=`.

| | |
| :---: | :---: |
| **[Magazine](https://caughtup-eight.vercel.app/demo?theme=magazine)** — clean single-column layout with airy spacing<br>[![Magazine theme](docs/images/hero-magazine.png)](https://caughtup-eight.vercel.app/demo?theme=magazine) | **[Broadsheet](https://caughtup-eight.vercel.app/demo?theme=broadsheet)** — classic multi-column morning paper with drop caps<br>[![Broadsheet theme](docs/images/theme-broadsheet.png)](https://caughtup-eight.vercel.app/demo?theme=broadsheet) |
| **[Gazette](https://caughtup-eight.vercel.app/demo?theme=gazette)** — headline-first, high-contrast editorial<br>[![Gazette theme](docs/images/theme-gazette.png)](https://caughtup-eight.vercel.app/demo?theme=gazette) | **[Ledger](https://caughtup-eight.vercel.app/demo?theme=ledger)** — compact financial daily on warm newsprint<br>[![Ledger theme](docs/images/theme-ledger.png)](https://caughtup-eight.vercel.app/demo?theme=ledger) |

## How it works

```mermaid
flowchart LR
  R["Runner<br/>(Cron / GitHub Actions)"]
  X["Official X API<br/>(read-only, BYOK)"]
  L["Your LLM<br/>(xAI / OpenAI / Anthropic)"]
  API["POST /api/editions<br/>(Bearer token)"]
  APP["Next.js App Router"]
  SB["Supabase Auth + Postgres<br/>(RLS)"]
  BR["Reader browser<br/>(Magic link or Sign in with X)"]

  R --> X
  R --> L
  R --> API
  API --> APP
  APP <--> SB
  BR <--> APP
```

- **Runner:** [`runner/README.md`](runner/README.md) or [`.github/workflows/caughtup-edition.yml`](.github/workflows/caughtup-edition.yml) — fetches timelines, calls your LLM, publishes edition JSON.
- **Reader:** Supabase PKCE sessions; allowlisted via `ALLOWED_EMAIL`, `ALLOWED_X_USER_ID`, and `private.allowlist` tables (see [`specs/`](specs/)).
- **Demo:** `/demo` serves a static sample edition — no account, no database.

## BYOK cost breakdown

You own the keys and the bill — the repo maintainer pays **$0** to host your reading habit.

| Piece | Who pays | Typical cost |
| --- | --- | --- |
| **Vercel** hosting | You | $0 on Hobby for a personal reader |
| **Supabase** Auth + Postgres | You | $0 on the Free tier for a single reader |
| **X API** (official, read-only timelines) | You (BYOK) | Pay-per-use on your X developer tier |
| **LLM** (edition JSON in the runner) | You (BYOK) | ~$3–15/mo for a typical personal digest (follow count & model) |

There is no bundled API proxy and no usage metering in the app.

## 5-minute quickstart

1. **Clone & install**

   ```bash
   git clone https://github.com/blagburn/caughtup.git
   cd caughtup
   npm ci
   ```

2. **Set up Supabase**

   - Create a project and run `supabase db push` (migrations under `supabase/migrations/`).
   - **Auth → URL configuration:** Site URL = your app origin; redirect allow-list includes `{APP_ORIGIN}/auth/callback`.
   - **Auth → Providers → Email:** enable magic link.
   - Add your email to `private.allowlist` (or use `reader@example.com` from `20261221000000_oss_example_allowlist.sql` for a smoke test only).

3. **Configure `.env.local`** — copy from [`.env.example`](.env.example):

   | Variable | Purpose |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Anon/publishable key |
   | `ALLOWED_EMAIL` | Your magic-link email (must match allowlist) |
   | `APP_ORIGIN` | e.g. `http://localhost:3000` |

4. **Run locally**

   ```bash
   npm run dev
   ```

   Open [`/demo`](http://localhost:3000/demo) with no account, or [`/signin`](http://localhost:3000/signin) for your allowlisted email.

5. **Publish your first edition**

   ```bash
   npm run generate:edition -- --dry-run --fixture tests/fixtures/edition-b.json
   ```

   Full runner setup: [`runner/README.md`](runner/README.md) · scheduled editions: [`.github/workflows/caughtup-edition.yml`](.github/workflows/caughtup-edition.yml).

<details>
<summary><strong>Optional: Sign in with X (read-only OAuth 2.0)</strong></summary>

1. **Supabase → Auth → Providers → X / Twitter (OAuth 2.0)** — provider key is `x`. Enable **Allow users without an email** if your X account has no email on file.
2. Set `ALLOWED_X_USER_ID` to your numeric X user id and add that id to `private.x_reader_allowlist` (migration `20261222000000_x_reader_allowlist.sql`).
3. Configure the X app with read-only scopes per [`specs/x-sign-in.md`](specs/x-sign-in.md).

Magic-link email remains the fastest path if you skip this step.

</details>

<details>
<summary><strong>Full environment variable reference</strong></summary>

| Name | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | Publishable key (never service-role) |
| `ALLOWED_EMAIL` | server | Magic-link allowlist |
| `ALLOWED_X_USER_ID` | server | Optional X user id allowlist |
| `ALLOW_GOOGLE_SIGNIN` | server | `"true"` to show Google sign-in (default off) |
| `APP_ORIGIN` | server | Public origin for redirects |
| `CAUGHTUP_PUBLISH_TOKEN` | server | Bearer for `POST /api/editions` |
| `CAUGHTUP_PUBLISHER_DB_URL` | server | Postgres URL for `caughtup_publisher` (pooler) |

</details>

<details>
<summary><strong>Local checks & privacy guards</strong></summary>

```bash
npm run lint
npm run typecheck
npm run test
npm run check:x
npm run build
```

Repo hygiene tests scan `src/`, `tests/`, `specs/`, `runner/`, and `supabase/` for placeholder-only emails, production Supabase URLs, and accidental X write surfaces.

</details>

## Specs, contributing, security

- **Feature specs:** [`specs/`](specs/)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md)
- **Security:** [`SECURITY.md`](SECURITY.md)
- **License:** [MIT](LICENSE) — copyright caughtUp Contributors