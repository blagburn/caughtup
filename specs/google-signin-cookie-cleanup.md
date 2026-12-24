# Google sign-in follow-up: PKCE verifier cookie cleanup

Status: LOCKED (Engineering, Nov 24 2026, 2:35 PM CT). Base: `main` @ 5389510 (PR #6 merged).
Scope: only the two Security/Grok nits from PR #6. Build to these acceptance tests. Nothing outside the file lane.

## Standing rules (verbatim)
never print or echo .env or keys, check identity on the server before any read or write, build to the written acceptance tests, keep the PR a draft until Security clears the exact final commit.
No force-push, no amend, no --no-verify. No hosted Supabase or Vercel changes. No new dependency, no env var, no DB change. caughtUp is read-only on X.

## Background
`@supabase/ssr` 0.12.7 writes three PKCE verifier cookies when `/auth/google` calls `signInWithOAuth`, all with the forced 400-day Max-Age:
- `<key>-code-verifier` (fixed key)
- `<key>-flow-<flowId>-code-verifier` (per-flow slot, flowId `[A-Za-z0-9_-]{8,64}`)
- `<key>-flows-code-verifier` (index of pending flows)
where `<key>` is the auth storage key `sb-<projectRef>-auth-token` (prod: `sb-example-auth-token`). Today a refused authorize URL on `/auth/google` still leaves those cookies, and `/auth/callback` never removes leftovers itself. They are not session cookies, but they should not linger for 400 days.

## Behaviour
### V. Verifier cookie matcher (new `src/app/auth/pkce-cookies.ts`, not a route)
1. `isPkceVerifierCookieName(name)` is true only for names matching `^sb-[a-z0-9]{1,64}-auth-token(-flow-[A-Za-z0-9_-]{8,64}|-flows)?-code-verifier(\.[0-9]{1,2})?$` (the optional `.N` covers @supabase/ssr chunking). It is false for the session cookie `sb-<ref>-auth-token`, its chunks `sb-<ref>-auth-token.0`/`.1`, and anything else.
2. `PKCE_VERIFIER_MAX_AGE_SECONDS = 600`.
3. `expireVerifierCookies(res, names)` sets, for each matching name, `Set-Cookie: <name>=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax` plus `Secure` exactly when `authCookieOptions().secure` is true. Direct deletion: it never calls `signOut`, never contacts Supabase.
4. Helpers take the names to expire from the request's cookie header (callback) or from the cookie store after the OAuth call (google route). They never read or log cookie values.

### G. `GET /auth/google`
1. Success (307 to the validated Supabase authorize URL): the verifier cookies written by `signInWithOAuth` in this response (the new flow slot, the flow index and the fixed key) keep their values and attributes (HttpOnly, SameSite=Lax, Path=/, Secure in prod) but carry `Max-Age=600` instead of 34560000. A verifier on the request that this response does not rewrite, such as a pending magic-link slot, gets no Set-Cookie and keeps its own expiry (specs/signin-wording-cleanup.md C.4). A verifier the SDK removed (an evicted slot) is expired. No other cookie is written.
2. Every `/signin?error=unavailable` exit after the Sec-Fetch-Site check (env misconfig, invalid Supabase URL, `signInWithOAuth` error or throw, missing url, refused authorize URL): every verifier cookie written in this response AND every verifier cookie on the incoming request is expired (`Max-Age=0`). No verifier cookie with a non-zero Max-Age is in the response.
3. 405 for non-GET methods (HEAD): unchanged, still no `Set-Cookie` at all (it must not clear an in-flight flow either). The cross-site refusal (`Sec-Fetch-Site` present and not `same-origin` or `none`, specs/signin-wording-cleanup.md C.5) is the same: 307 `/signin?error=unavailable` with no `Set-Cookie` at all and no Supabase call.
4. Still never reads Host, X-Forwarded-Host, Origin, Referer or query params; the only header it reads is `Sec-Fetch-Site`. No-store and security headers unchanged.

### C. `GET /auth/callback`
1. On EVERY exit path (misconfig, error/error_code params, missing code, repeated or malformed `sb_flow_id`, exchange error, null user, non-allowlisted, unverified Google identity, thrown error, and success) the response expires every verifier cookie present on the incoming request (`Max-Age=0`). The verifiers are single-use; nothing reuses them after the callback. This also expires another flow's pending slot; specs/signin-wording-cleanup.md C.7 keeps that by decision.
2. Success still sets the session cookie(s) with Max-Age 34560000 (unchanged) and never expires `sb-<ref>-auth-token` or its chunks. `clearSession` and all redirect targets from PR #6 are unchanged.

### D. Docs
`tests/CONTRACT.md:175` (older callback bullet) is reworded to the current behaviour: failures go to `/signin?error=failed` or `/signin?error=not_allowed`; only misconfig and a missing code with no error params go to bare `/signin`. Add a short CONTRACT entry for this follow-up's tests.

## Acceptance tests (unit; CI runs the full suite)
- AT-C1 `tests/pkce-cookies.test.ts` (new): matcher true for the three prod-shaped names and a `.0` chunk of each; false for `sb-example-auth-token`, `sb-example-auth-token.0`, `.1`, `sb-x-auth-token-flow-short-code-verifier` (flowId < 8), `other-code-verifier`, `sb-REF-auth-token-code-verifier` (uppercase ref), names with spaces or `;`, and a 300-char name. `expireVerifierCookies` emits Max-Age=0, Path=/, HttpOnly, SameSite=Lax, Secure in production, empty value, and nothing for non-matching names.
- AT-C2 `tests/auth-google-route.test.ts`: success response has all three verifier Set-Cookies with Max-Age=600 and the attributes above, and no 34560000 verifier cookie; each `unavailable` exit (at least: blank ALLOWED_EMAIL, invalid NEXT_PUBLIC_SUPABASE_URL, signInWithOAuth error, throw, refused URL) returns only Max-Age=0 verifier cookies, including one that was present on the incoming request; HEAD still has no Set-Cookie. Use the real `@supabase/ssr` client where the existing tests do, or a cookie-store mock that records writes.
- AT-C3 `tests/auth-callback.test.ts` and/or `tests/auth-callback-location.test.ts`: with the three verifier cookies on the request, every exit path listed in C.1 returns Max-Age=0 for each of them; success additionally keeps the session cookie write (if mocked, assert the session cookie is never expired); a request with no verifier cookies gets no verifier Set-Cookie.
- AT-C4: every existing test passes unchanged (only additions); CI 6/6 green on the exact head; Grok 4.7 xhigh review on the exact head; Security clears the exact head before undraft.

## File lane (exact)
- `specs/google-signin-cookie-cleanup.md` (this file)
- `src/app/auth/google/route.ts`
- `src/app/auth/callback/route.ts`
- `src/app/auth/pkce-cookies.ts` (new; shared helper for the two routes; Next route files may not export helpers)
- `tests/auth-google-route.test.ts`
- `tests/auth-callback.test.ts`
- `tests/auth-callback-location.test.ts`
- `tests/pkce-cookies.test.ts` (new)
- `tests/CONTRACT.md`
NOT touched: `src/lib/route-policy.ts`, `tests/route-policy.test.ts`, `src/lib/taste/**` (taste-taps builder running in parallel), `middleware.ts`, `src/lib/supabase/**`, `src/lib/csp.ts`, package files, `supabase/**`, `.github/**`.

## Noted, not built here (built later)
- Requiring `email_verified` on the Google identity in the callback: built in specs/signin-wording-cleanup.md B.
- A cross-site page forcing a top-level GET to `/auth/google` to overwrite an in-flight verifier: built in specs/signin-wording-cleanup.md C (per-flow verifiers and the Sec-Fetch-Site guard).
