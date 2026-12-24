# Sign in with X (read-only) + user id allowlist

Status: LOCKED (build to these acceptance tests). Base stacks on PR #12 until merged.
Path: `specs/x-sign-in.md`.

## Standing rules

Same as other slices: server-validated sessions, no secrets in repo, no hosted Supabase/Vercel changes from the build agent. caughtUp stays **read-only on X** (`npm run check:x`). OAuth uses **minimal read-only scopes** only—configure in the Supabase Twitter/X provider dashboard; the app does not request extra scopes.

## Decisions

1. **Primary sign-in:** plain `GET /auth/x` → Supabase Auth `x` provider ("X / Twitter (OAuth 2.0)").
2. **Allowlist:** `ALLOWED_X_USER_ID` (numeric X user id, server env). Canonical app field: `identity_data.sub` on the `x` (or legacy `twitter`) identity from `getUser()`. Canonical JWT field for RLS: `user_metadata.provider_id` (string), matched against `private.allowlist.x_user_id`.
3. **Magic link** remains optional fallback when `ALLOWED_EMAIL` is set (unchanged neutral message and allowlist-before-Supabase).
4. **Google** only when `ALLOW_GOOGLE_SIGNIN=true` (default off): keeps `/auth/google` and Google callback rules from `specs/google-sign-in.md`.
5. **DB:** new migration only—`private.allowlist.x_user_id`, `private.is_reader()`, `private.is_matt()` delegates to `is_reader()`. No edits to applied migration files.
6. **PKCE / CSP / middleware** patterns unchanged; add `/auth/x` to public paths.

## User flow

1. Signed-out visit → `/signin` with **Sign in with X** (primary), optional Google button, then magic link.
2. `GET /auth/x` → PKCE verifier cookies → 307 to Supabase `/auth/v1/authorize?provider=x&redirect_to=...`
3. X consent (read-only scopes) → `/auth/callback` → exchange → `getUser()` → allowlist + identity checks → `/archive`.

## Behaviour

### A. `GET /auth/x`

Mirrors `GET /auth/google` (`specs/google-sign-in.md` A) with `buildXOAuthParams`, `isSupabaseXAuthorizeUrl`, and `provider=x` (`isSupabaseXAuthorizeUrl` also accepts legacy `provider=twitter`).

### B. `/auth/callback`

Reader allowlist via `isAllowedReader()`. `readerIdentitiesAccepted()` enforces Google email rules when a Google identity exists and `identity_data.sub` for each x/twitter identity.

### C. `/signin`

X button first; Google only if `ALLOW_GOOGLE_SIGNIN=true`. `unavailable` copy references X sign-in.

### D. Env

| Name | Required | Purpose |
| --- | --- | --- |
| `ALLOWED_X_USER_ID` | primary | Numeric X user id allowlist |
| `ALLOWED_EMAIL` | optional fallback | Magic link + optional Google email path |
| `ALLOW_GOOGLE_SIGNIN` | optional (`false`) | When `true`, show Google button and accept `/auth/google` |

Fail closed when `APP_ORIGIN` is invalid and neither `ALLOWED_X_USER_ID` nor `ALLOWED_EMAIL` is configured.

## Acceptance tests

- Unit: `tests/x-signin.test.ts`, `tests/auth-x-route.test.ts` (ported from Google suite).
- Unit: `tests/allowlist-user.test.ts` for `sub` / `provider_id` matching.
- Callback/middleware/magic-link suites stay green; Google tests run only with `ALLOW_GOOGLE_SIGNIN=true` where applicable.
- pgTAP: `private.is_reader()`, `x_user_id` column, `is_matt()` still gates RLS.

## Matt manual steps (Supabase)

1. Authentication → Providers → **X / Twitter (OAuth 2.0)** (not deprecated Twitter): enable OAuth 2.0, client id/secret, **read-only scopes only** (`users.read`, `tweet.read`).
2. Insert your numeric X user id into `private.allowlist` (`x_user_id` column) for your row (or add a row with only `x_user_id` if email-less).
3. Set `ALLOWED_X_USER_ID` in Vercel; keep `ALLOWED_EMAIL` if you still want magic link.
4. Redirect URL: `{APP_ORIGIN}/auth/callback` (unchanged).