# Google sign-in + long-lived session

Status: LOCKED (Engineering, Nov 24 2026, 1:07 PM CT; Matt accepted every recommendation below). Path: `specs/google-sign-in.md`.
Base: `main` @ e1fca51. Build to these acceptance tests. Nothing outside the file lane.

## Standing rules (verbatim)
never print or echo .env or keys, check the user/session on the server before any read or write, build to the written acceptance tests, keep the PR a draft until Security clears the exact final commit.
No force-push, no amend, no --no-verify. No hosted Supabase or Vercel config changes from the build; Matt makes them himself. The Google client secret never appears in chat, the repo, PR text, logs, or CI. caughtUp stays read-only on X.

## Why
Matt wants one tap ("Sign in with Google") and to be asked again almost never. Today the magic link uses PKCE, so the link only works in the same browser that asked for it; opening it from the Mail app or another device fails or lands in the wrong browser. That (not session length) is the main source of friction. Server-side the session is already long: refresh tokens never expire on the Free plan (no time-box or inactivity timeout set; those are Pro-only), and `@supabase/ssr` 0.12.7 forces auth-cookie `Max-Age` to 400 days on every write. Supabase auth logs for the last 24h show no refresh-token failures.

## Decisions (locked unless Matt says otherwise)
1. **Magic link stays** as a fallback, unchanged (same form, same neutral message, same allowlist-before-Supabase rule). Google becomes the primary button.
2. **No new dependency, no new env var, no DB change, no migration, no CSP change, no middleware change.**
3. **Sign-up stays disabled** in Supabase. A Google account whose verified email matches Matt's existing confirmed user is automatically linked to that user (Supabase Auth "automatic linking"); any other Google account hits `signup_disabled` and no user is created. The app re-checks the allowlist anyway (defense in depth), and RLS `private.is_matt()` checks the JWT email against `private.allowlist`, so even a stray session reads nothing.
4. **Start via GET link, not a form POST.** The page CSP has `form-action 'self'`, and Chromium browsers apply form-action to the redirect chain after a form submit (MDN notes implementations vary), so a POST that 303s to supabase.co would be blocked. A plain `<a href="/auth/google">` top-level navigation is not subject to form-action. (Login-CSRF is not a concern: PKCE binds the code to a verifier cookie in the initiating browser, and only Matt's account can complete. A cross-site start is refused anyway, so another site cannot replace a pending sign-in: see A.5.)
5. **No `login_hint`** (it would put the allowlisted email in a URL any visitor can trigger) and **no `prompt`** param (Google's default: no chooser when one account is signed in, chooser when several). No extra Google scopes; no `access_type=offline` (we never call Google APIs).
6. **No `next` on the Google flow.** `redirectTo` is exactly `APP_ORIGIN + "/auth/callback"`; the SDK appends `?sb_flow_id=<flowId>` (specs/signin-wording-cleanup.md C). Supabase accepts that redirect with no dashboard change because it is on the Site URL's host (C.6). After sign-in Matt lands on the callback's default (`/archive`), same as the magic link today.
7. **Session lifetime:** keep Supabase defaults (JWT 3600s, refresh rotation on, reuse interval 10s, no time-box, no inactivity timeout). Keep the 400-day cookie. N = 400 days of cookie life, refreshed on every visit; in practice he is asked again only if he signs out, clears cookies, or uses a new browser/device.

## User flow
1. Matt opens any caughtUp page signed out -> 307 to `/signin` (unchanged).
2. `/signin` shows: masthead, a "Sign in with Google" button (Google-branded: white, G mark as inline SVG, label "Sign in with Google"), then a rule and "Or email me a link" above the existing email form.
3. Tap the button -> `GET /auth/google` -> server creates the PKCE verifier cookies for a new flow and 307s to `https://example.supabase.co/auth/v1/authorize?provider=google&redirect_to=<APP_ORIGIN>/auth/callback?sb_flow_id=<flowId>&code_challenge=...` (`redirect_to` URL-encoded).
4. Supabase -> Google account screen (one tap, or none if already signed in to Google and consented) -> Supabase -> `GET /auth/callback?sb_flow_id=<flowId>&code=...`.
5. Callback exchanges the code with that flow's verifier, `getUser()`, re-checks the allowlist and the Google identity's `email_verified` -> 307 `/archive` with session cookies (Max-Age 400 days).
6. Any failure (wrong account, cancelled, tampered, expired) -> `/signin?error=<code>` showing one fixed sentence; no session cookies remain.

## Behaviour (build to this)
### A. `GET /auth/google` (new route handler, `src/app/auth/google/route.ts`)
1. `export const dynamic = "force-dynamic"`. Only `GET` is exported (other methods get Next's 405).
2. If `ALLOWED_EMAIL` is blank or `APP_ORIGIN` fails `parseAppOrigin` -> 307 `appUrl("/signin?error=unavailable")`; Supabase is never called.
3. Otherwise `createClient()` (existing `src/lib/supabase/server.ts`, so the verifier cookie gets the shared httpOnly/lax/secure options) and call
   `signInWithOAuth({ provider: "google", options: { redirectTo: origin + "/auth/callback", skipBrowserRedirect: true } })`. No `queryParams`, no `scopes`. The server client sets `auth.experimental.appendPkceFlowIdToRedirects`, so the SDK adds `?sb_flow_id=<flowId>` to `redirectTo` (specs/signin-wording-cleanup.md C.1).
4. The returned `data.url` must pass `isSupabaseAuthorizeUrl(url, NEXT_PUBLIC_SUPABASE_URL, origin)`: parses as a URL; `https:` (or `http:` only when the Supabase URL itself is http, for local); origin equals the Supabase URL's origin; pathname exactly `/auth/v1/authorize`; `provider=google`; `redirect_to` exactly `origin + "/auth/callback?sb_flow_id=" + <flowId>` with the flow id matching `^[A-Za-z0-9_-]{8,64}$` and no other parameter (the bare `origin + "/auth/callback"` is refused). Fail, `error` set, or a throw -> 307 `/signin?error=unavailable`.
5. Pass -> 307 `Location: data.url`. Every response from this route carries `NO_STORE_HEADERS` and the security headers (via `redirectTo`). No request header (Host, X-Forwarded-Host, Origin, Referer) is read for any URL. The one header the route reads is `Sec-Fetch-Site`: present and not `same-origin` or `none` -> 307 `/signin?error=unavailable` before any Supabase call, with no cookie written or expired. A missing header starts normally (specs/signin-wording-cleanup.md C.5).
6. Pure helpers live in `src/lib/google-signin.ts` (`buildGoogleOAuthParams(origin)`, `isSupabaseAuthorizeUrl(...)`) so they unit-test without Next.

### B. `/auth/callback` (modify)
1. Unchanged: PKCE exchange, `getUser()`, allowlist check, `signOut()` for non-allowlisted, no-store, `safeNextPath`, redirects only from `APP_ORIGIN`. Added by specs/signin-wording-cleanup.md: a single valid `sb_flow_id` selects that flow's verifier for the exchange (repeated or malformed -> `/signin?error=failed` with no exchange; absent -> the fixed verifier key), and every Google identity on the `getUser()` result must have `identity_data.email_verified === true` and an allowlisted `identity_data.email`, else `clearSession()` and `/signin?error=failed`.
2. New: if the query has `error` or `error_code` (Supabase sends `error=access_denied&error_code=signup_disabled` for an unknown Google account), redirect `/signin?error=not_allowed` when `error_code` is `signup_disabled`, else `/signin?error=failed`. `exchangeCodeForSession` is NOT called. The raw values are never echoed.
3. New: exchange/getUser failure -> `/signin?error=failed`; signed-in but not allowlisted -> `signOut()` then `/signin?error=not_allowed`. Missing `code` with no error params -> `/signin` (unchanged). Misconfig -> `/signin` (unchanged).

### C. `/signin` page (modify)
1. Server component reads `searchParams.error`. Only these map to text; anything else (including arrays, long or odd values) shows nothing:
   - `not_allowed` -> "That account can't sign in to caughtUp."
   - `failed` -> "Sign-in didn't finish. Try again."
   - `unavailable` -> "Google sign-in isn't available right now. Use the email link below."
   Text is from a fixed map in `src/lib/signin.ts` (`signinErrorMessage(code)`); the param is never rendered.
2. Google button is a plain `<a href="/auth/google">` (not `next/link`, so nothing prefetches it). Styles in a new CSS module; no change to `globals.css` or `edition.css`.
3. Byline changes from "Sign in with a one-time link." to "Sign in to read today's edition."; the magic-link form is unchanged.

### D. Route policy (modify `src/lib/route-policy.ts`)
Add `/auth/google` to `PUBLIC_PATHS` (exact, plus one trailing slash). `/auth/googleX`, `/auth/google/x`, `/AUTH/google` stay protected (pages -> 307 /signin).

## Acceptance tests / done criteria (each needs evidence in the PR)
AT-G1 **Allowlisted Google user gets in.**
- Unit (`tests/auth-google-route.test.ts`): with env set, GET calls `signInWithOAuth` exactly once with `{ provider: "google", options: { redirectTo: APP_ORIGIN + "/auth/callback", skipBrowserRedirect: true } }` (deep-equal, no extra keys); returns 307 to the mocked authorize URL; has `Cache-Control: private, no-cache, no-store...` and `X-Robots-Tag: noindex`.
- Unit: Host / X-Forwarded-Host / Origin set to `evil.example` do not change `redirectTo`.
- Unit (`tests/auth-callback.test.ts`): code + allowlisted user (Google-shaped user: `app_metadata.provider = "google"`, `identities[0].provider = "google"` with `identity_data.email_verified: true` and the allowlisted `identity_data.email`) -> 307 `APP_ORIGIN/archive`, `signOut` not called.
- Live (Matt): on prod, tap Google on Mac Chrome and iPhone Safari -> lands on /archive, editions visible. Supabase Users page shows ONE user for Matt with providers email + google (linked, not a second user).

AT-G2 **Another Google account is rejected and sees no editions.**
- Unit: callback with `?error=access_denied&error_code=signup_disabled&error_description=...` -> 307 `/signin?error=not_allowed`, `exchangeCodeForSession` not called, no Set-Cookie with a session value.
- Unit: callback where exchange succeeds but `getUser()` returns `other@example.com` -> `signOut()` called once, 307 `/signin?error=not_allowed`.
- Unit (existing middleware tests extended): a valid non-allowlisted session on `/archive`, `/e/2026-11-24/morning` -> 307 /signin + signOut; `/api/anything` -> 401.
- Existing pgTAP `rls.test.sql`: authenticated non-allowlisted user selects 0 editions (already covered; must stay green).
- Live (Matt, optional second Google account): ends on /signin with "That account can't sign in to caughtUp."; Supabase Users shows no new user; `curl` of `/archive` with no cookies -> 307 /signin.

AT-G3 **Magic link still works.**
- All existing tests in `tests/signin.test.ts`, `tests/signin-action.test.ts`, `tests/auth-callback*.test.ts` pass unchanged (only additions allowed), except the four pre-existing exact-Location values updated to `?error=` by the Amendment (build round 1) below.
- Unit (`tests/signin-page.test.ts`): /signin HTML still contains the email form posting to the server action, and the neutral message behaviour is unchanged.
- Live (Matt): request a link on prod in the same browser, click it -> /archive.

AT-G4 **Callback rejects open redirects and state tampering.**
- Unit: all existing `next` cases (`//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:alert(1)`, `/%2F%2Fevil.com`, `/.//evil.com`) still -> `/archive`.
- Unit: `isSupabaseAuthorizeUrl` refuses: other host (`https://evil.example/auth/v1/authorize?...`), look-alike host (`https://example.supabase.co.evil.example/...`), userinfo (`https://x@example.supabase.co/...`), wrong path (`/auth/v1/authorizeX`, `/auth/v1/token`), `provider=github`, missing provider, `redirect_to` of another origin or `APP_ORIGIN/auth/callback?next=//evil.com`, `javascript:` and non-URL strings. `/auth/google` then 307s to `/signin?error=unavailable`.
- Unit: `exchangeCodeForSession` returning an error (missing or wrong PKCE verifier, reused code, tampered code) -> 307 `/signin?error=failed`, no session cookie.
- Unit: `/signin?error=<script>`, `?error=not_allowed&error=x`, 5 kB value -> no error text rendered and nothing reflected.
- Live: `curl -i "https://your-app.example.com/auth/callback?code=bogus"` -> 307 `/signin?error=failed`, no `sb-` cookie set. `curl -i "https://example.supabase.co/auth/v1/callback?state=tampered&code=x"` -> Supabase refuses (no redirect carrying a `code` to caughtUp).
- Unit (`tests/route-policy.test.ts`): `/auth/google` and `/auth/google/` public; `/auth/googleX`, `/auth/google/x`, `/AUTH/google` protected.

AT-G5 **Session lasts 400 days and refreshes silently.**
- Unit (`tests/supabase-cookies-real.test.ts` extended): an auth cookie written through the real `@supabase/ssr` server client with `authCookieOptions()` has `Max-Age=34560000`, `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- Unit (`tests/middleware-auth-cookies.test.ts`, existing or extended): an expired access token with a valid refresh token -> middleware refreshes and passes `/archive`, writing new cookies with Max-Age 34560000.
- Live: after Matt's first Google sign-in, DevTools shows the `sb-example-auth-token*` cookies expiring ~400 days out. Follow-up check (post-merge, not a merge gate): still signed in on day 7 and day 30 on both devices without being asked.

AT-G6 **Gates.** CI 6/6 green on the exact head; `npm run check:x` clean; Grok xhigh APPROVE on the exact head; Security CLEAR on the exact head (login change); PR stays draft until then; Matt's live check of G1-G5 on prod after his Google/Supabase setup is done.

## File lane (exact)
New
- `specs/google-sign-in.md` (this file)
- `src/app/auth/google/route.ts`
- `src/lib/google-signin.ts`
- `src/app/signin/google-button.tsx`
- `src/app/signin/signin.module.css`
- `tests/auth-google-route.test.ts`
- `tests/google-signin.test.ts`
- `tests/signin-page.test.ts`

Modified
- `src/app/signin/page.tsx`
- `src/app/auth/callback/route.ts`
- `src/lib/route-policy.ts`
- `src/lib/signin.ts` (add `signinErrorMessage`; magic-link code untouched)
- `tests/auth-callback.test.ts`
- `tests/auth-callback-location.test.ts` (Amendment, build round 1: one Location value)
- `tests/route-policy.test.ts`
- `tests/middleware.test.ts` (add `/auth/google` to the public-path cases)
- `tests/middleware-auth-cookies.test.ts` (only if the refresh case is not already covered)
- `tests/supabase-cookies-real.test.ts` (Max-Age assertion)
- `tests/CONTRACT.md` (auth section: Google flow + error codes)

Not touched: `middleware.ts`, `src/lib/csp.ts`, `src/lib/supabase/**`, `src/components/**`, `src/app/e/**`, `src/app/archive/**`, `src/app/api/**`, `src/app/globals.css`, `src/app/edition.css`, `supabase/**`, `package.json`, lockfile, `.github/**`, `README.md`, `.env.example`, `next.config.ts`.
(The taste-taps build runs in parallel. Shared files: ONLY `src/lib/route-policy.ts` and `tests/route-policy.test.ts`; this PR merges first, so keep the change there to the one `PUBLIC_PATHS` entry and its test cases, and do not reformat or reorder anything else in those two files.)

## Hosted settings (Matt does these himself; the build does not)
Supabase project `example`:
1. Authentication -> Sign In / Providers -> Google: Enable; Client ID + Client Secret pasted by Matt; "Skip nonce check" OFF; "Allow users without an email" OFF.
2. Authentication -> URL Configuration: Site URL `https://your-app.example.com`; Redirect URLs contains exactly `https://your-app.example.com/auth/callback` (already needed by the magic link; confirm, add if missing; no wildcards, no localhost, no preview URLs). The `?sb_flow_id=` form needs no extra entry: Supabase accepts any redirect on the Site URL's scheme, host and port (specs/signin-wording-cleanup.md C.6).
3. Authentication -> Sign In / Providers -> "Allow new users to sign up": stays OFF. "Allow manual linking": stays OFF.
4. Sessions: no change (JWT expiry 3600, refresh token rotation ON, reuse interval 10s; time-box and inactivity timeout are Pro-only and stay unset).
Vercel: no change (no new env var; `APP_ORIGIN`, `ALLOWED_EMAIL`, Supabase public vars unchanged).

## Matt's manual steps (DONE Nov 24 2026: Google client in Testing with owner@example.com as the only test user; Supabase Google provider on; sign-ups OFF; manual linking OFF; Site URL set)
Google Cloud (console.cloud.google.com, signed in as the Google account whose Gmail is on the allowlist):
1. Create a project named "caughtUp".
2. Open Google Auth Platform -> Get started. App name "caughtUp", support email = your Gmail, Audience = External, contact email = your Gmail. Agree and create.
3. Audience: leave Publishing status on "Testing" and add your Gmail as the only test user (Google itself then refuses every other account).
4. Data Access -> Add or remove scopes: tick `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. Save.
5. Clients -> Create client -> Web application, name "caughtUp web".
   - Authorized JavaScript origins: `https://your-app.example.com`
   - Authorized redirect URIs: `https://example.supabase.co/auth/v1/callback`
   - Create.
6. The next dialog is the ONLY time Google shows the full Client secret. Keep that tab open (or Download JSON to your Mac) and go straight to step 7.
Supabase (supabase.com/dashboard -> project caughtup):
7. Authentication -> Sign In / Providers -> Google: turn it on, paste the Client ID and Client secret yourself, leave "Skip nonce check" and "Allow users without an email" off, Save. Delete the downloaded JSON afterwards if you made one.
8. Same page: confirm "Allow new users to sign up" is OFF and "Allow manual linking" is OFF.
9. Authentication -> URL Configuration: confirm Site URL is `https://your-app.example.com` and Redirect URLs has `https://your-app.example.com/auth/callback` (add it if missing; nothing else).
10. Tell Engineering "Google is set up" (no IDs or secrets).

## Product answers (locked by Matt; the bold answer is the decision)
1. Keep the magic link? **Yes, as the fallback below the Google button.** Costs nothing and saves you if Google or the provider config breaks.
2. Which Google account? **The same Gmail that is on the allowlist.** A different address (e.g. a work account) would hit sign-up-disabled and be refused; adding it would mean changing ALLOWED_EMAIL and `private.allowlist` (a DB write, separate approval).
3. Google audience: Testing (only you as test user) or In production? **Testing.** Google blocks every other account before Supabase sees it. Trade-off: Google may show a "this app is being tested" notice with a Continue tap on the rare occasions you sign in again. If that bugs you, switch to In production later; basic scopes need no Google review.
4. Show the account chooser every time (`prompt=select_account`)? **No.** One tap is the goal; Google shows the chooser on its own when several accounts are signed in.
5. Where to land after sign-in? **/archive, same as today** (no `next` in this build). Landing on the edition you tapped from chat can be a follow-up once sign-in redirects carry `next`.
6. How to live-test before merge? **Merge after unit tests + reviews, then live-check on prod.** Previews sit behind Vercel sign-in and adding preview or localhost URLs to Supabase's redirect list widens the login surface. The magic link stays as the safety net if Google misbehaves.
7. Consent screen will say "to continue to example.supabase.co". **Accept it.** A branded auth domain is a paid Supabase add-on; not worth it for a one-user app.

## Out of scope
Home-screen app mode, sign-out button, custom auth domain, One Tap / FedCM, any Google API access, taste taps.

## Sources
- Supabase, Sign in with Google (web, PKCE/server flow, scopes, callback URL, verifier cookie must reach the browser): https://supabase.com/docs/guides/auth/social-login/auth-google
- Supabase, Server-side auth for Next.js with @supabase/ssr: https://supabase.com/docs/guides/auth/server-side/nextjs
- Supabase, User sessions (refresh tokens never expire; time-box/inactivity are Pro-only; reuse interval 10s; keep cookies far-future): https://supabase.com/docs/guides/auth/sessions
- Supabase, Identity linking (automatic linking by email): https://supabase.com/docs/guides/auth/auth-identity-linking
- Supabase Auth source: `internal/api/external.go` (`CreateAccount` branch returns `signup_disabled` when `DisableSignup`; `LinkAccount` branch does not) and `internal/models/linking.go` (only verified emails link): https://github.com/supabase/auth
- `@supabase/ssr` 0.12.7 `dist/main/cookies.js` + `utils/constants.js`: set-cookie `maxAge` forced to `DEFAULT_COOKIE_OPTIONS.maxAge = 400*24*60*60`.
- Google Auth Platform: client secret visible only at creation; Testing audience and test users: https://support.google.com/cloud/answer/15549257 and https://support.google.com/cloud/answer/15544987
- CSP `form-action` applies to redirects after form submission: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action

## Amendment (build round 1)
Approved by Engineering, Nov 24 2026, during the build.
- B.3 moves the callback's failure redirects from bare `/signin` to `/signin?error=failed` and `/signin?error=not_allowed`. That conflicts with four pre-existing exact-Location assertions, and B.3 wins. Only those four Location expectations change, to the new `?error=` value; every other assertion in those tests (status, `signOut` calls, header checks, "not evil") is kept:
  - `tests/auth-callback.test.ts`, non-allowlisted user after exchange -> `/signin?error=not_allowed`.
  - `tests/auth-callback.test.ts`, `exchangeCodeForSession` error -> `/signin?error=failed`.
  - `tests/auth-callback.test.ts`, spoofed-host failure redirect -> `/signin?error=failed`.
  - `tests/auth-callback-location.test.ts`, `getUser()` error with a null user -> `/signin?error=failed` (still `signOut()` once).
- `tests/auth-callback-location.test.ts` joins the file lane (Modified) for that one value.
- After a successful exchange, a `getUser()` error or a null user -> `signOut()`, then `/signin?error=failed`.
- An authenticated, non-allowlisted user -> `signOut()`, then `/signin?error=not_allowed`.
- `signinErrorMessage(code)` returns the fixed sentence (a string) or `null`.
- AT-G3's first bullet now allows exactly these four Location changes; nothing else in the existing magic-link tests changes.

## Amendment (fix round 1)
From the read-only Security review of aeb4b10, Nov 24 2026. Same file lane; `src/lib/route-policy.ts` and `tests/route-policy.test.ts` are not touched. Every existing assertion is kept; the tests below are additions, written red first.
- **F1 (should-fix), `src/app/auth/callback/route.ts`.** After a successful `exchangeCodeForSession`, every failure path leaves no session cookie. New `clearSession(supabase)`: `await signOut()`; if that returns an error (5xx, 429, network: global signOut then keeps the local cookies) or throws, call `signOut({ scope: "local" })`, best effort, never throws. Used on the null-user path, the non-allowlisted path, and in the `catch` when the exchange had already succeeded (`supabase` and an `exchanged` flag live outside the `try`). No signOut when the exchange itself fails or throws. Happy path unchanged; signOut is called exactly once when it succeeds.
  Tests (`tests/auth-callback.test.ts`, new describe "fix round 1, F1"):
  - `getUser()` rejects after the exchange -> `signOut()` once, 307 `/signin?error=failed`.
  - non-allowlisted user, `signOut()` returns an error (503, 429, network) -> second call `signOut({ scope: "local" })`, 307 `/signin?error=not_allowed`.
  - null-user path, `signOut()` returns an error -> local fallback, 307 `/signin?error=failed`.
  - `signOut()` throws (non-allowlisted; both global and local throw; `getUser()` rejects and signOut throws) -> local fallback, clean 307, never a 500.
  - exchange throws -> no signOut, 307 `/signin?error=failed`; successful global signOut -> called exactly once with no args.
- **F2 (nit), `src/app/auth/google/route.ts`.** Next aliases HEAD to GET, so HEAD would set a stray PKCE verifier cookie. Inside `GET`, any `request.method` other than `GET` -> 405 with `Allow: GET`, `NO_STORE_HEADERS` and the security headers, before any client is created. `HEAD` stays un-exported. Also fail closed to `/signin?error=unavailable` before `createClient()` when `parseAppOrigin(NEXT_PUBLIC_SUPABASE_URL)` is null. The request param is renamed and read for its method only (the eslint-disable is gone); Host, X-Forwarded-Host, Origin, Referer and query params are still never read.
  Tests (`tests/auth-google-route.test.ts`, new describe "fix round 1, F2"):
  - HEAD -> 405, `Allow: GET`, no Location, no Set-Cookie, `createClient` and `signInWithOAuth` not called, no-store + security headers; `HEAD` still not exported.
  - plain GET still 307s to the authorize URL.
  - `NEXT_PUBLIC_SUPABASE_URL` missing, blank, non-URL, `javascript:`, `ftp:`, with a path, or with userinfo -> 307 `/signin?error=unavailable`, `createClient` not called, no Set-Cookie.
- **F3 (nit), `src/lib/google-signin.ts` `isSupabaseAuthorizeUrl`.** Also refuses, on the raw string before URL normalization: any character outside printable ASCII (0x21-0x7e) or a backslash; any fragment (including an empty `#`); an `@` anywhere in the raw authority (including empty userinfo such as `https://@host`); a raw path (between the authority and `?` or `#`) that is not exactly `/auth/v1/authorize`, so dot segments (`/foo/../auth/v1/authorize`) and `%2e%2e` are refused. The raw URL must start with exactly the parsed scheme plus `//` (so `https:host/...` and `https:///host/...` are refused).
  Tests (`tests/google-signin.test.ts`, new describe "fix round 1, F3"):
  - still accepts the canonical URL, one with PKCE params, and the local http URL; accepts the URL the real `@supabase/ssr` client builds for prod and local (no network).
  - refuses leading/trailing/inner space, tab, CR, LF, NUL, DEL, non-ASCII, fullwidth dot in host, U+2028.
  - refuses backslash in authority, path, after host, and in the query.
  - refuses `#frag`, empty `#`, and a fragment before the query.
  - refuses `https://@host`, `https://:@host`, `https://x@host`, and `@` with no path.
  - refuses `/foo/../auth/v1/authorize`, `/auth/v1/./authorize`, `/auth/v1/x/../authorize`, `/x/%2e%2e/...`, `/x/%2E%2E/...`, `/x/.%2e/...`, `/auth/v1/%2e/authorize`, `/auth/v1/%61uthorize`, `https:host/...`, `https:///host/...`.

## Amendment (signin-wording-cleanup, Nov 27 2026)
specs/signin-wording-cleanup.md B and C changed this flow. Decisions 4 and 6, the user flow, A.3, A.4, A.5, B.1, AT-G1 and hosted setting 2 above are updated in place. The fix round 1 F2 line "read for its method only" no longer holds: `/auth/google` also reads the request cookies (specs/google-signin-cookie-cleanup.md G) and `Sec-Fetch-Site` (A.5). Host, X-Forwarded-Host, Origin, Referer and query params are still never read.
