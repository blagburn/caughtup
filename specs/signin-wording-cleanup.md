# Sign-in cleanup: votes order wording, email_verified, per-flow PKCE verifiers

Status: locked (Nov 27, 2026). Matt approved this PR on Nov 27 at 3:49 PM CT.
Base: main at bfe8ad7. Branch: `t3/signin-wording-cleanup`.

## Goal
Make the docs and comments state the real order inside `POST /api/votes`, refuse a Google
sign-in whose Google email is not verified, and stop one sign-in flow from breaking another
flow's pending PKCE verifier.

## In scope
1. Wording. `specs/taste-taps.md` step 2, the header comment in `src/app/api/votes/route.ts`
   and the comment in `src/lib/auth/require-matt-api.ts` state the real order: the middleware
   checks identity first; inside the votes handler the per-IP limiter runs, then the Origin
   check, then identity (`getUser()` + allowlist). No body and no DB read or write happen before
   identity passes. A comment that only narrates is deleted, not reworded.
2. `email_verified` on Google sign-in (PR #6 nit 2). See design B.
3. Login-CSRF nuisance (PR #6 nit 3): a cross-site top-level `GET /auth/google` overwrites a
   pending magic-link verifier. See design C.

## Out of scope
- X sign-in, a separate taste token, Vercel Firewall.
- Any Supabase dashboard or auth setting change, and any hosted DB change or migration. If the
  build finds it needs one, it stops and reports.
- Any change to the session cookie name, the middleware, the route policy, the allowlist, or
  PR #7's verifier cleanup on `/auth/callback` (every exit still expires the verifier cookies
  on the request).
- No new dependency, no version bump, no new env var.

## Files touched (the lane)
- `specs/signin-wording-cleanup.md` (this file), `specs/taste-taps.md`, `specs/google-sign-in.md`,
  `specs/google-signin-cookie-cleanup.md`
- `src/app/api/votes/route.ts`, `src/lib/auth/require-matt-api.ts`
- `src/app/auth/callback/route.ts`, `src/app/auth/google/route.ts`, `src/app/auth/pkce-cookies.ts`
- `src/lib/google-signin.ts`, `src/lib/supabase/server.ts`
- `tests/auth-callback.test.ts`, `tests/auth-callback-location.test.ts`,
  `tests/auth-google-route.test.ts`, `tests/google-signin.test.ts`, `tests/pkce-cookies.test.ts`,
  `tests/pkce-cookies-next-finalize.test.ts`, `tests/supabase-cookies-real.test.ts`,
  `tests/signin-action.test.ts`, `tests/signin.test.ts`
- `tests/auth-email-verified.test.ts` (new), `tests/auth-pkce-flows.test.ts` (new)
- `tests/CONTRACT.md` (only to list the new tests)

A change outside this list stops and asks first.

## Design

### A. Wording
- `specs/taste-taps.md` step 2: the middleware checks identity before the handler runs; inside
  the handler the order is rate limit (request headers and an in-memory counter), Origin, then
  identity. Nothing else is read and nothing is written before identity passes.
- `src/app/api/votes/route.ts` header: the same order in one short list.
- `src/lib/auth/require-matt-api.ts`: describe what the function checks and in what order
  (config, Origin, `getUser()`, allowlist). Drop the sentence "Nothing is read or written by
  the caller until this returns ok", which is no longer true for the votes caller.

### B. email_verified on Google sign-in
In `/auth/callback`, after `exchangeCodeForSession`, `getUser()` and the allowlist check:
1. Read `user.identities` from the `getUser()` result (server-validated, never from the query,
   the session JWT alone, or `user_metadata`).
2. If `user.identities` is not an array, refuse.
3. Every entry must be an object (not an array) whose `provider` is a non-empty string. Any
   other entry (`null`, `{}`, a string, an array, a non-string or empty `provider`) refuses,
   so a malformed entry can never be read as "not Google".
4. For every identity with `provider === "google"`: `identity_data.email_verified` must be
   exactly boolean `true`, and `identity_data.email` must pass `isAllowedEmail`. A missing,
   `false`, string `"true"`, or any other value refuses.
5. Refused -> `clearSession()` and 307 `/signin?error=failed`, the same generic failure as any
   other failed sign-in, with no session cookie left on the response.
6. A user with no Google identity (magic link only) is not affected by this check.
7. Every refusal after a successful exchange (not allowlisted, `email_verified`, a malformed
   identity, a `getUser()` failure, a thrown error) also expires the session cookie
   `sb-<ref>-auth-token` and each `.N` chunk of it that is on the request or was written by
   the exchange, directly on the response: empty value, `Max-Age=0` and `Expires` at the
   epoch, the same way `expireVerifierCookies` does. This holds whatever `signOut` returned
   (an error such as 500 or 429, or a throw): a throwing signOut removes nothing, and
   signOut's own removal carries only `Max-Age=0`, which Next's cookie parser drops when it
   re-parses `Set-Cookie`. Only cookie names are used. The success path never touches the
   session cookies.
This needs no Supabase setting: the Google identity's `identity_data` already carries Google's
`email_verified` claim.

### C. Per-flow PKCE verifiers
Cause: @supabase/ssr 0.12.7 / auth-js 2.119.2 already store each flow's verifier in its own
cookie (`<key>-flow-<flowId>-code-verifier`, indexed in `<key>-flows-code-verifier`), but they
also mirror the newest verifier into the fixed `<key>-code-verifier`, and a server exchange
with no flow id reads only that fixed key. So any new start (Google or magic link) breaks the
other pending flow.

Fix, using the SDK's own mechanism (smallest change, no new cookie names):
1. `src/lib/supabase/server.ts`: pass `auth: { experimental: { appendPkceFlowIdToRedirects: true } }`.
   The SDK then appends `sb_flow_id=<flowId>` to `redirectTo` / `emailRedirectTo`.
2. `/auth/callback`: read `sb_flow_id` from the query. If it appears exactly once and matches
   `^[A-Za-z0-9_-]{8,64}$`, call `exchangeCodeForSession(code, { flowId })`. If it appears more
   than once or is malformed, answer `/signin?error=failed` without calling the exchange. If it
   is absent, call `exchangeCodeForSession(code)` as today (links sent before this deploy keep
   working through the fixed key).
3. `isSupabaseAuthorizeUrl` accepts `redirect_to` only in the exact form
   `APP_ORIGIN + "/auth/callback?sb_flow_id=" + <id matching the pattern>`, with no other query
   parameter and nothing else in it. The old bare form is refused (the flag is always on).
4. `/auth/google` success path: shorten to `Max-Age=600` only the verifier cookies this response
   writes (the new flow slot, the index and the fixed key), never a verifier slot that came in
   on the request. A pending magic-link slot keeps its own expiry.
5. `/auth/google` refuses cross-site starts: if `Sec-Fetch-Site` is present and is not
   `same-origin` or `none`, answer 307 `/signin?error=unavailable` with no Supabase call and no
   cookie written or expired. Missing header (older browsers, tools) behaves as today. This is
   the one extra request header the route reads; the spec note in A.6 of
   `specs/google-sign-in.md` is updated to say so.
6. Redirect URL allowlist: Supabase Auth accepts any redirect on the same scheme, host and port
   as the Site URL (`https://your-app.example.com`), so `/auth/callback?sb_flow_id=...`
   needs no dashboard change. Matt's live check confirms both flows end to end.
7. Accepted residuals, for Security to rule: the SDK ring keeps at most 5 pending flows; and a
   forced navigation to `/auth/callback` still expires all verifiers on the request (PR #7
   cleanup, kept unchanged by decision).
   Build note: the 5-flow bound is auth-js's bound on the flow index
   (`PKCE_MAX_CONCURRENT_FLOWS = 5`), not on the slot cookies. The index is read, changed and
   written without a lock, so two concurrent starts (two tabs) can lose one index update. The
   losing flow still completes, but its slot is missing from the index, so ring eviction never
   removes it and it can outlive the bound. Each such race can orphan one extra slot; it lasts
   until a callback expires it, a failed `/auth/google` start expires it, or its Max-Age runs
   out. That Max-Age depends on the start: a Google start's slot gets `Max-Age=600` from
   `/auth/google`, while a magic-link start's slot keeps @supabase/ssr's 400-day Max-Age, so an
   orphaned magic-link slot from concurrent starts can live up to 400 days. Eviction by the
   ring and the forced-callback cleanup stay accepted nuisances.

## Acceptance tests

### Wording (tests/auth-pkce-flows.test.ts or an existing source-guard test)
- W1 `specs/taste-taps.md` step 2, `src/app/api/votes/route.ts` and
  `src/lib/auth/require-matt-api.ts` no longer contain "Nothing is read or written by the
  caller" or "Nothing is read or written before this passes"; the route header names the order
  rate limit -> Origin -> identity.

### email_verified (tests/auth-email-verified.test.ts)
- EV1 Google identity with `email_verified: true` and the allowlisted email -> 307 `/archive`,
  `signOut` not called.
- EV2 Google identity with `email_verified: false` -> `signOut` called, 307
  `/signin?error=failed`, no session cookie with a value on the response.
- EV3 Google identity with no `email_verified` key, and with `"true"` (string), `1`, `null` ->
  each refused as EV2.
- EV4 Google identity verified but `identity_data.email` not allowlisted -> refused as EV2.
- EV5 Magic-link user (only an `email` identity) -> 307 `/archive` as today.
- EV6 `identities` missing or not an array -> refused as EV2.
- EV7 Two Google identities, one unverified -> refused.
- EV8 `user_metadata.email_verified: true` with the Google identity unverified -> refused
  (proves the check reads the identity, not metadata).
- EV9 A malformed `identities` entry -> refused as EV2: `[null]`, `[{}]`,
  `[{provider: ["google"]}]`, `[{provider: ""}]`, `["google"]`, an array entry, and a
  malformed entry after a valid one.

### Session expiry on refusal (tests/auth-pkce-flows.test.ts, real @supabase/ssr with a fake fetch)
- SX1 For each refusal after a successful exchange (not allowlisted, unverified Google,
  malformed identities, `getUser()` error, `getUser()` throws) with `signOut` answering 204,
  500 or 429, failing on the network, or throwing, and with the session stored whole or in
  chunks: after Next's finalization the response expires `sb-<ref>-auth-token` and every
  `.N` chunk on the request or written by the exchange (empty value, `Max-Age=0` or `Expires`
  at the epoch), and the cookie jar keeps no session cookie. On success the written session
  cookies keep their value.
- SX1 chunk index 100 and up: with `signOut` answering 500 or 429, or throwing, a `.100` and
  `.1000` chunk on the request and the `.100`+ chunks written by a large exchange are each
  expired after Next's finalization, while `sb-<ref>-auth-token.01` and `.1a` are left alone.

### Per-flow verifiers (tests/auth-pkce-flows.test.ts, real @supabase/ssr with a fake fetch)
- F1 The server client is created with `experimental.appendPkceFlowIdToRedirects === true`.
- F2 Start a magic link, then `GET /auth/google` in the same cookie jar, then complete the
  magic-link callback with its `sb_flow_id`: the token call receives the magic-link verifier
  and sign-in succeeds.
- F3 The reverse: start Google, then a magic link, then complete the Google callback with its
  `sb_flow_id`: the Google verifier is used.
- F4 Callback with `sb_flow_id` repeated, or malformed (`../x`, 7 chars, 65 chars, `%00`) ->
  `/signin?error=failed`, no token call.
- F5 Callback with no `sb_flow_id` -> exchange called with no flow id (fixed key), as today.
- F6 `/auth/google` success: a magic-link slot present on the request is not re-set (no
  Set-Cookie for that name); the new slot, the index and the fixed key are set with
  `Max-Age=600`.
- F7 `Sec-Fetch-Site: cross-site` and `same-site` -> 307 `/signin?error=unavailable`,
  `signInWithOAuth` not called, no Set-Cookie at all. `same-origin`, `none` and missing ->
  normal start.
- F8 `isSupabaseAuthorizeUrl`: accepts `redirect_to=<origin>/auth/callback?sb_flow_id=<valid>`;
  refuses the bare form, an extra parameter, a repeated `sb_flow_id`, an invalid id, a
  different path or origin, and a fragment.
- F9 PR #7 behaviour unchanged: every callback exit still expires the verifier cookies on the
  request; `/auth/google` failures still expire them; the existing cleanup tests pass unchanged
  except where they pin the bare `redirect_to` form, the old "re-set every verifier" rule, or
  that a refusal after the exchange leaves the session cookie unexpired (AT-C3 in
  `tests/auth-callback.test.ts`, which design B step 7 replaces).

## Done criteria
- Every acceptance test above exists, fails on main or on a named mutant, and passes on head.
- `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass; CI green on the
  exact head.
- Mutation check kills at least: drop the email_verified check; accept any truthy value; read
  `user_metadata` instead of the identity; drop the flow id from the exchange; drop the
  experimental flag; accept a malformed flow id; re-set request slots to 600 s; drop the
  Sec-Fetch-Site guard; accept the bare `redirect_to` form; skip malformed identity entries;
  drop the explicit session-cookie expiry on refusal.
- Specs and comments match the code; no narration-only comments.
- Before/after table in the PR body.
- Plain-text pass on commit messages, PR title and body, and docs.
- PR stays a draft labeled `t3` until Security clears the exact final commit.

## Standing rules
Never print or echo .env or keys, check identity on the server before any read or write, build
to the written acceptance tests, keep the PR a draft until Security clears the exact final
commit. No code comments about workarounds, TODOs or narration. No force-push, amend, or
`--no-verify`. Bot PR comments start with "agent:". caughtUp is read-only on X. No hosted DB
writes or migrations, and no Supabase dashboard changes.
