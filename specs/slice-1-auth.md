# Slice 1: skeleton, Matt-only magic-link auth, noindex, RLS, CI

Status: LOCKED spec (Engineering, Nov 20 2026). Build to these acceptance tests. Nothing outside this file lane.

## Standing rules (verbatim)
never print or echo .env or keys, check the user/session on the server before any read or write, build to the written acceptance tests, keep the PR a draft until Security clears the exact final commit.
Strictly read-only on X; nothing posts, likes, follows, or DMs. Never put tokens or keys in chat, PR bodies, comments, logs, or files outside env stores.

## Scope
- Next.js App Router + TypeScript (strict), npm, Node 22+. Vitest for unit tests. ESLint (next config).
- Supabase magic link via `@supabase/ssr` + `@supabase/supabase-js`. Publishable key only in the app this slice; NO service-role key anywhere in this slice.
- Routes:
  - `/signin` (public): email form. Server action / POST handler only. Neutral message after submit, identical for every email.
  - `/auth/callback` (public): exchanges the PKCE `code` for a session, then re-checks the allowlist.
  - `/api/editions` (public at middleware level): returns `501 {"error":"not_implemented"}` for every method. Slice 2 adds the bearer token.
  - `/` -> redirect to `/archive` (slice 2 changes it to the latest edition).
  - `/archive`: lists editions (date, slot, style) newest first, read from Supabase with the user's session.
  - `/e/[date]/[slot]`: reads one edition by (date, slot) with the user's session; 404 if not found or params invalid (`date` must match `^\d{4}-\d{2}-\d{2}$`, `slot` in morning|evening). Placeholder render only (masthead, date/slot/style, section titles + headlines). 
  - `/robots.txt`: `User-agent: *` / `Disallow: /`.
- Env (server, never NEXT_PUBLIC except the two Supabase public values): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `ALLOWED_EMAIL`, `APP_ORIGIN` (e.g. `https://your-app.example.com`). Missing `ALLOWED_EMAIL` or `APP_ORIGIN` = fail closed (every protected route 401/redirect, sign-in sends nothing).
- Design tokens only (no layouts yet): CSS variables `--color-paper #F6F3EA`, `--color-ink #121212`, `--color-byline #5E5A52`, `--color-rule #C9C3B4`, `--color-link #1F3A5F`, `--color-card #FFFFFF`; fonts via `next/font/google`: Playfair Display (900), Libre Caslon Text (400/700, italic), Libre Franklin (400/700). Container max 1200px; phone 390.

## Auth rules
1. `normalizeEmail(s) = s.trim().toLowerCase()`. Allowed iff `normalizeEmail(input) === normalizeEmail(ALLOWED_EMAIL)`. No alias folding: `owner+tag@example.com`, `owner.dot@example.com`, unicode look-alikes, embedded CR/LF, commas, multiple addresses all REFUSED. Input over 254 chars refused.
2. Sign-in: allowlist checked on the server BEFORE any Supabase call. Allowed -> `signInWithOtp({ email: normalized, options: { shouldCreateUser: false, emailRedirectTo: APP_ORIGIN + "/auth/callback" } })`. Refused -> no Supabase call. Both paths show the same neutral text: "If that address is on the list, a sign-in link is on its way." Supabase errors are swallowed into the same text (no enumeration, no error detail).
3. `emailRedirectTo` and every redirect target are built from `APP_ORIGIN`, never from Host / X-Forwarded-Host / Origin headers.
4. Callback: optional `next` param is honored only if it is a same-origin relative path: starts with `/`, not `//`, not `/\`, no scheme, no control chars; otherwise `/archive`. After the exchange, `getUser()` and re-check the allowlist; not allowed -> `signOut()` and redirect `/signin`.
5. Middleware (`middleware.ts`) runs on every path except `_next/static`, `_next/image`, `favicon.ico`, `robots.txt`. Public: `/signin`, `/auth/callback`, `/api/editions` (exact path match, plus trailing slash; NOT prefix tricks like `/signinX` or `/api/editions-admin`). Everything else: `supabase.auth.getUser()` (server-validated, never `getSession()` alone) AND allowlist check on `user.email`. Fail -> pages: 307 to `/signin`; `/api/*`: 401 JSON `{"error":"unauthorized"}`. A valid session for a non-allowlisted user (created out of band) is treated as signed out (and signed out).
6. Server components / route handlers that read data re-check the session + allowlist themselves (`requireMatt()` helper), not only middleware.

## Headers / noindex
- Every response (incl. 401, 404, redirects, /signin, /api/*) has `X-Robots-Tag: noindex, nofollow, noarchive`. Set in `next.config` `headers()` for `/:path*` AND in middleware.
- Root layout metadata `robots: { index: false, follow: false }` -> `<meta name="robots" content="noindex, nofollow">`. No OpenGraph / Twitter card metadata anywhere.
- Also: `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.

## Database (supabase/migrations, applied to project `example`)
- `private.allowlist(email text primary key)` in schema `private` (not exposed via the API), seeded with the one allowed email. `public.is_matt()` SECURITY DEFINER, `set search_path = ''`, returns true iff `auth.role() = 'authenticated'` and `lower(auth.jwt()->>'email')` is in `private.allowlist`.
- `editions(id uuid pk default gen_random_uuid(), date date not null, slot text check in (morning,evening), style text check in (A,B), published_at timestamptz not null, next_edition_at timestamptz not null, payload jsonb not null, reads_used int check 0..60, created_at timestamptz default now(), unique(date, slot))`.
- `stories(id uuid pk, edition_id uuid fk editions on delete restrict, section_key text check in (front,ai,baseball,faith,markets,people), story_key text check ~ '^[a-z0-9-]{1,64}$', position int not null, unique(edition_id, section_key, story_key))`.
- `ratings(id uuid pk, user_id uuid not null default auth.uid() fk auth.users, edition_id uuid fk, story_key text, style text check A|B, vote text check up|down, created_at, updated_at, unique(user_id, edition_id, story_key))`.
- `finish_answers(id uuid pk, user_id uuid not null default auth.uid(), edition_id uuid fk, style text check A|B, answer text check yes|not_quite, created_at, updated_at, unique(user_id, edition_id))`.
- RLS ENABLED and FORCED-by-default deny on all four tables. `revoke all` from `anon` and `authenticated` first, then grant only:
  - editions, stories: `select` to authenticated, policy `using (public.is_matt())`.
  - ratings, finish_answers: `select, insert, update` to authenticated; policies `using (public.is_matt() and user_id = auth.uid())` / `with check (public.is_matt() and user_id = auth.uid())`. No delete.
  - No insert/update/delete policy or grant on editions/stories for anon/authenticated (service role inserts in slice 2).
- Immutability trigger on editions and stories: `BEFORE UPDATE OR DELETE` raises an exception for every role, including service_role.
- `supabase/tests/rls.test.sql` (pgTAP) proves AT-4 below.

## CI (.github/workflows/ci.yml, on pull_request + push to main)
Six jobs: `lint`, `typecheck`, `unit` (vitest), `build` (next build with dummy public env), `no-x-writes`, `rls` (supabase CLI `db start` + `supabase test db`).
- `scripts/check-no-x-writes.sh [dir...]`: exits 1 if any file under the given dirs (default: repo minus `node_modules`, `.next`, `.git`, `specs/`, and its own fixture dir `scripts/__fixtures__/`) contains an X write: hosts `api.x.com`, `api.twitter.com`, `upload.twitter.com`, `upload.x.com`; paths `/2/tweets`, `/likes`, `/retweets`, `/following`, `/dm_conversations`, `/dm_events`, `/bookmarks` (write verbs), `/1.1/statuses/update`; MCP/tool names `create_posts`, `create_post`, `delete_post`, `like_post`, `unlike_post`, `repost`, `retweet`, `follow_user`, `unfollow_user`, `send_dm`, `create_dm`, `dm_send`, `xchat_send`. Case-insensitive. The app makes no X API calls at all in this slice.

## Acceptance tests / done criteria (numbered; each needs evidence in the PR)
1. **Signed out is locked out.** `curl` (no cookies) of `/`, `/archive`, `/e/2026-11-20/morning`, `/e/x/y`, `/admin`, `/api/anything`, `/api/editions-admin`, `/signinX`, `/_next/../archive`, `/archive?x=1` -> pages 307 `Location: /signin` (absolute on APP_ORIGIN or relative), `/api/*` 401. `/signin` 200, `/robots.txt` 200, `/api/editions` 501 (GET and POST). Unit: middleware tests for each path class.
2. **Only Matt gets a link.** Unit: sign-in action calls `signInWithOtp` exactly once, with `shouldCreateUser:false` and `emailRedirectTo === APP_ORIGIN + "/auth/callback"`, only for the allowlisted email (incl. `"  Owner@Example.com "`); zero calls for `owner+tag@example.com`, `owner.dot@example.com`, `other@example.com`, `owner@example.com\r\nbcc:x@y.z`, `a@b.c,owner@example.com`, empty, 300-char input; identical response text for all. Live: a refused email produces no `/otp` entry in Supabase auth logs.
3. **Matt reaches /archive.** Unit: middleware lets an allowlisted `getUser()` result through to `/archive`; a valid user with another email gets 307 `/signin` (pages) / 401 (api) and `signOut` is called. Callback `next` handling: `/archive` ok; `//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:alert(1)`, `/%2F%2Fevil.com` -> `/archive`. Live: Matt's own magic-link sign-in (his inbox; Matt does this himself).
4. **RLS proven.** pgTAP + live SQL on the project: anon cannot select/insert/update/delete any table; authenticated non-allowlisted user cannot select editions or insert ratings; authenticated Matt can select editions/stories, insert/update his own ratings + finish_answers, cannot insert/update/delete editions or stories, cannot write a rating with another `user_id`; update/delete of an edition fails even as service_role (trigger).
5. **noindex everywhere.** `X-Robots-Tag: noindex` on `/signin`, a 307, a 401, `/api/editions`, `/robots.txt`; `<meta name="robots" content="noindex, nofollow">` in `/signin` HTML; no `og:` / `twitter:` meta; robots.txt disallows all.
6. **X write guard bites.** Unit test runs `scripts/check-no-x-writes.sh scripts/__fixtures__/x-write` (contains `fetch("https://api.x.com/2/tweets", {method:"POST"})` and `create_posts`) and expects exit 1; runs it on `src/` and expects exit 0. CI job `no-x-writes` green on the PR.
7. **CI 6/6 green** on the exact head; `next build` passes; no secrets in repo (`.env*` gitignored except `.env.example` with empty values).

## File lane
`package.json`, lockfile, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `middleware.ts`, `src/**`, `app/**` (or `src/app/**`), `supabase/**`, `scripts/**`, `.github/workflows/ci.yml`, `.env.example`, `.gitignore`, `README.md`, `tests/**`. Nothing else.

## Out of scope
Publish token + edition insert (slice 2), style A/B layouts (3-4), thumbs/finish UI (5), any X calls.

## Amendment (conductor, fix round 1)
- **is_matt() moved to `private`.** The Supabase security advisor flagged `public.is_matt()` (SECURITY DEFINER) as callable through `/rest/v1/rpc` by anon and authenticated. The new migration `20261120010000_slice1_hardening.sql` (the applied first migration is unchanged) creates `private.is_matt()` with the same body, SECURITY DEFINER and `set search_path = ''`; grants `usage on schema private` and `execute on private.is_matt()` to `authenticated` only; recreates every policy as `(select private.is_matt())`; and drops `public.is_matt()`. Read `public.is_matt()` in "Database" above as `private.is_matt()`. anon has no usage on `private`, and only the owner can read `private.allowlist`.
- **NOT NULL hardening** (same migration): `editions.slot, style, reads_used (default 0), created_at`; `stories.edition_id, section_key, story_key`; `ratings.edition_id, story_key, style, vote, created_at, updated_at`; `finish_answers.edition_id, style, answer, created_at, updated_at`. Also: FK `finish_answers.user_id -> auth.users(id)`; check `ratings.story_key ~ '^[a-z0-9-]{1,64}$'`; a BEFORE UPDATE trigger on `ratings` and `finish_answers` sets `updated_at = now()` and rejects (42501) changes to `user_id`, `edition_id`, `story_key` (ratings), `style`, `created_at`.
