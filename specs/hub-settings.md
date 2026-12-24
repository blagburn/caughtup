# Hub and settings: folio strip, account menu, archive, settings, sign out

Status: locked (Nov 28, 2026). Matt locked the Gemini design ("caughtUp Hub – Gemini",
https://app.paper.design/file/01M8HEHY2AWMQ8A0JK4WNEM43B) and accepted all five answers below.
Base: main at bfe8ad7. Branch: `t3/hub-settings`.

## Goal
Give the reader a way around the app: back to past editions, to a settings page, and out
(sign out). Today the edition page has no navigation at all.

## Locked answers (Matt, Nov 28)
1. Single reader only. The allowlist (`ALLOWED_EMAIL`, `private.allowlist`) and every RLS
   policy stay exactly as they are.
2. `/` redirects to the latest edition.
3. No time-zone setting in v1. Schedule is read-only, in Central time.
4. Reset clears ALL of the reader's taps, after a confirm step.
5. No section hiding in v1. The Sections block is read-only.

## In scope
1. **Folio strip** under the masthead double rule on the edition, archive and settings pages.
   - Left: `ARCHIVE` link to `/archive`. On an edition page, also a previous-issue hop
     (for example `← Thu, Nov 26 · Evening`) to the nearest earlier edition. On archive and
     settings, `← LATEST EDITION` links to `/`.
   - Right: an `ACCOUNT ▾` trigger (monogram from the first letter of the email). It opens a
     popover with the signed-in email, the sign-in method, links to Latest edition (`/`),
     Archive (`/archive`) and Settings (`/settings`), and a Sign out button. Built with
     `<details>`/`<summary>` so it opens with no client JavaScript. On mobile the panel is
     full width inside the page gutters, with 44px touch targets.
   - The `caughtUp` wordmark links to `/`.
2. **Edition pager** at the bottom of every edition, under the "You're caught up." footer:
   `‹ Previous` / `All editions` / `Next ›`. When there is no next edition yet, the Next slot
   shows `Next edition at <time>` from the edition's own `nextEditionAt` (no link). When there
   is no earlier edition, Previous is absent.
3. **`/archive` restyled** in the edition look, from real rows only:
   - `ALL | MORNING | EVENING` filter as links (`/archive`, `/archive?slot=morning`,
     `/archive?slot=evening`). Any other `slot` value means ALL.
   - A Latest banner: newest edition's date, slot, lead headline (`editionTitle`), and
     `READ EDITION →`.
   - A date rail grouped by month, newest first. Each date that has at least one edition gets
     a row with a Morning cell and an Evening cell. A cell with an edition shows the lead
     headline and links to `/e/<date>/<slot>`. On the newest date only, a missing later slot
     shows `Arrives at <time>` taken from the newest edition's `nextEditionAt`, or nothing if
     that is absent. Any other missing slot shows `No morning edition` / `No evening edition`.
     No date without an edition is ever shown.
   - Mobile: full-width date headers with stacked Morning / Evening rows.
4. **`POST /auth/signout`**: Origin check, then identity on the server, then sign out, then
   `303` to `appUrl("/signin")`.
5. **`/settings`** with an `ON THIS PAGE` anchor rail (`#schedule`, `#taste`, `#sections`,
   `#account`) and blocks in this order:
   - **Schedule** (read-only): `Morning · 6:30 AM CT`, `Evening · 6:30 PM CT`, and a line that
     the schedule is set by the publishing routine. No inputs.
   - **Taste taps**: last-30-day total, more and less counts; top source handles; recent taps
     (newest first, at most 20) each with a Remove control; `Reset all taste taps` with an
     inline confirm step (`Confirm reset` / `Cancel`). Remove and Reset call
     `DELETE /api/votes`.
   - **Sections** (read-only): the six section keys with their 30-day more/less counts and
     `ALWAYS ON` for Front Page, `INCLUDED` for the rest. No toggles or inputs.
   - **Account**: email, sign-in method, and the Sign out button.
6. **`DELETE /api/votes`**: delete one of the signed-in reader's votes by id, or all of them.
7. Mobile layouts as in the Gemini boards (390px wide, no horizontal scroll).

## Out of scope
- Multi-user readers, allowlist or RLS changes, any hosted DB migration, new env var, new
  dependency.
- Time-zone setting, landing-page setting, delivery schedule changes, notifications.
- Section hiding, ordering or source editing.
- "Sign out everywhere" (global scope).
- Any change to sign-in, `/auth/callback`, `/auth/google`, PKCE cookies,
  `src/lib/auth/require-matt-api.ts`, `src/lib/supabase/**`, `middleware.ts`,
  `src/lib/route-policy.ts`, `src/lib/csp.ts`, CI, or `GET /api/taste`.
- Changing what `POST /api/votes` does.

## Files touched (the lane)
- `specs/hub-settings.md` (this file)
- `src/app/page.tsx`
- `src/app/archive/page.tsx`
- `src/app/settings/page.tsx` (new)
- `src/app/auth/signout/route.ts` (new)
- `src/app/api/votes/route.ts` (add DELETE only; POST unchanged)
- `src/app/e/[date]/[slot]/page.tsx`
- `src/app/edition.css`, `src/app/hub.css` (new)
- `src/components/edition/Edition.tsx`, `src/components/edition/Masthead.tsx`,
  `src/components/edition/CaughtUpFooter.tsx`
- `src/components/hub/**` (new: folio strip, account menu, pager, archive view, settings view,
  settings client controls)
- `src/lib/hub/**` (new: latest/adjacent edition lookups, archive grouping, sign-in method
  label, settings data)
- `src/lib/taste/vote-delete-input.ts` (new)
- `scripts/render-hub-fixture.mjs`, `scripts/render-hub-fixture.entry.tsx` (new; fixture
  harness for screenshots, same approach as `scripts/render-edition-fixture.*`)
- `verify/hub-settings/*.png` (new)
- Tests: `tests/archive-page.test.ts`, `tests/edition-page.test.ts` (update);
  new `tests/hub-*.test.ts`, `tests/auth-signout-route.test.ts`,
  `tests/votes-delete-route.test.ts`, `tests/settings-page.test.ts`,
  `tests/home-redirect.test.ts`; `tests/CONTRACT-hub.md` (new)

A change outside this list stops and asks first. Do not edit `tests/CONTRACT.md`,
`tests/setup.ts` or `src/lib/publish/rate-limit.ts`.

Amendment (Nov 28): `tests/taste-votes-route.test.ts` joins the lane for one change only.
Its V13 and R6 tests list DELETE among the methods that answer 405. Drop DELETE from those two
tests (they keep GET, PUT, PATCH, OPTIONS, HEAD) and expect `Allow: POST, DELETE`. Nothing
else in that file changes. R6's "without using the POST budget" still holds for the 405
methods; DELETE now shares the budget (VD1).

Amendment 2 (Nov 28, fix round 1):
- `tests/archive-page.test.ts`: the `dateRow` helper builds its pattern from a plain template
  string, so `\b` and `[\s\S]` are lost and AR2, AR3, AR5 can never pass. Use `String.raw`.
- `tests/edition-page.test.ts`: the legacy assertion that the page has no `<a>` other than X
  source links and `#` anchors conflicts with HF1, HF2 and EP1. Narrow it to links inside the
  stories; the fixed hub paths (`/`, `/archive`, `/settings`, `/e/<date>/<slot>`) are allowed
  outside them.
- `tests/taste-votes-route.test.ts`: also remove the now-unused `DELETE` import (lint warning).
- `scripts/render-edition-fixture.mjs` and `scripts/render-edition-fixture.entry.tsx` join the
  lane only to stub `next/link` the same way the hub harness does, so the existing edition
  harness runs again. No other change there; `verify/pictures/` and `verify/slice-3/` stay
  untouched.
- Previous/next lookups must not depend on a 200-row window: query the nearest earlier and
  later edition directly (by date, then slot), so every edition gets correct neighbours.

Amendment 3 (Nov 28, fix round 2):
- EP6 joins the acceptance tests: an edition outside any recent window still gets the right
  previous and next, from direct nearest-earlier / nearest-later queries filtered on the
  current date and slot. Mutant: windowed lookup -> EP6 red.
- SC2 must also catch "send on the first press" in the component itself. The reset button's
  press goes through one exported function (for example `pressReset(state, fetchImpl)`) that
  returns the next state and is the only place that calls `resetTasteTaps`; the component's
  click handler calls it and nothing else. SC2 drives that function. Mutant: make the first
  press from `idle` call `resetTasteTaps` -> SC2 red.
- Phone layout of /settings follows the Gemini board: stat labels TOTAL / MORE / LESS on one
  line, recent-tap rows with a right-aligned Remove control at least 44x44 (no full-width
  button under each row), and the ON THIS PAGE rail as one row of chips on phones.
- The current page is marked: `aria-current="page"` and the link colour on the active folio
  link (ARCHIVE on /archive) and the active settings rail item. AR3's "exactly one active
  link" check therefore looks only inside the filter nav, and also checks the folio ARCHIVE
  link is marked.

Overlap with open PR #10 (`t3/signin-wording-cleanup`): only `src/app/api/votes/route.ts`.
PR #10 rewrites the header doc comment; this PR adds the DELETE handler and replaces the
`DELETE` 405 stub at the bottom. Leave the header comment alone so the two merge cleanly.


Amendment 4 (Nov 28, fix round 3, from the security review at add6454):
- Sign-out must clear the session even when the handler's own `getUser()` fails or returns no
  user. After the Origin and config checks pass, the 303 response always expires every request
  cookie whose name starts with `sb-` (including chunked `.0`, `.1`, ... cookies), with
  `Max-Age=0`, `Path=/` and the same cookie options the app sets them with, whether or not
  `signOut` ran or threw. SO4 changes: no user or an error from `getUser()` still answers 303 to
  `/signin` AND the response expires the `sb-*` cookies sent with the request. New SO8: when
  `getUser()` errors, a later request with the same cookies carries none of them (the response
  sets each to expire). Mutant: skip cookie expiry on the no-user path -> SO4/SO8 red.
- Date display helpers in `src/lib/hub/format.ts` accept only real calendar dates with a
  four-digit year from 1000 to 9999; anything else (2026-02-30, 0001-01-01) is treated as
  invalid and the row is skipped, not shifted. New FD1 in `tests/hub-format.test.ts`.
- Account menu: the Latest edition item shows the newest edition, not the one being read. On
  an edition page that is not the newest, add a second line `Reading: <Day, Mon D · Slot>`.
- Settings rail: `aria-current` follows the URL hash on load and on `hashchange` as well as
  clicks; no scroll tracking needed.
- Desktop settings stat labels go back to TOTAL TAPS / MORE LIKE THIS / LESS LIKE THIS; the
  short TOTAL / MORE / LESS labels are phone only. Inactive archive filters use the rule-colour
  border and grey text like the settings chips.

Amendment 5 (Nov 28, fix round 4, from the security review at 935b55d):
- Sign-out writes the expiry for every `sb-*` name (whole and chunked, including any chunk the
  SDK wrote during the request) through the request cookie store after `signOut`, so it is the
  last write and survives Next's response finalization. The final Set-Cookie for each name
  carries `Max-Age=0` AND `Expires=Thu, 01 Jan 1970 00:00:00 GMT`. If the cookie store throws,
  the route logs a fixed code and sets the same expiry on the response. SO4 and SO5 also assert
  `Expires`. New SO9: when `signOut` succeeds and writes its own removals plus a refreshed
  chunk, the final header for each `sb-*` name is the expiry; a second SO9 case covers the
  cookie-store fallback. Tests run Next's real cookie merge. Mutants: drop Expires, expire
  before `signOut`, expire on the response only -> SO4/SO5/SO9 red.
- Latest-edition lookup: `readAdjacentEditions` returns `isNewest`, true only when the later
  edition read succeeded and found nothing. If that read fails, the page reads the newest edition
  directly; if that also fails, the menu Latest item shows "The newest issue" and there is no
  `Reading:` line (HF6 updated). The account menu shows `Reading:` only when the newest edition
  is known. New HF7 covers both an error result and a thrown failure.
- Settings stat labels: full TOTAL TAPS / MORE LIKE THIS / LESS LIKE THIS above phone width,
  wrapping inside the cell where needed, with the numbers aligned at the bottom. The hub harness
  checks 1440, 768, 760, 697, 667, 641, 640 and 390 for no overflow and aligned numbers.
- Pager links are at least 44x44 at 390 (`min-width: 44px`); BR2 checks width and height.

Amendment 6 (Nov 28, fix round 8, from the Security review at 999e559, review 6100252804):
- Problem: every page sends `Referrer-Policy: no-referrer` (`src/lib/security-headers.ts`). Under
  that policy a browser form POST, even to the same origin, carries `Origin: null`. Step 2 of
  "POST /auth/signout" refuses `null`, so in a real browser the Sign out button answers `403`
  and the session cookie stays. Every earlier test sent a hand-built `Origin`.
- Decision (option b): keep `Referrer-Policy: no-referrer` unchanged. `/auth/signout` accepts
  `Origin: null` only when `Sec-Fetch-Site` is exactly `same-origin` AND `Sec-Fetch-Mode` is
  exactly `navigate`. The three header values are compared as exact strings: no trimming,
  lower-casing, prefix or substring match. A header that arrives more than once (joined by the
  runtime as `a, b`) does not match. Every other `null` case stays `403`. An `Origin` equal to
  `parseAppOrigin(APP_ORIGIN)` is still accepted as before. The check runs after the config
  check (step 1) and before `cookies()`, `createClient()` and any Supabase call. Nothing else in
  the route, the middleware (including its `307` for signed-out POSTs), `security-headers.ts`
  or the `/auth/signout` redirect changes.
- Files touched in this round (all already in the lane unless marked new):
  `src/app/auth/signout/route.ts`, `src/components/hub/SettingsControls.tsx`,
  `tests/auth-signout-route.test.ts`, `tests/hub-vote-delete-input.test.ts`,
  `tests/hub-settings-double-click.test.ts`, and, new, `tests/auth-signout-policy.test.ts`,
  `scripts/verify-signout-browser.mjs` and `verify/hub-settings/signout-browser.txt`.
  `src/lib/taste/vote-delete-input.ts` is NOT changed in this round: its UUID pattern was
  already anchored, so I04 is covered by the test (DI2) only. No change to `package.json`, the
  lockfile, env vars, migrations, `middleware.ts` or `src/lib/security-headers.ts`. The PNGs do
  not change.
- Step 2 of "POST /auth/signout" and SO2 are amended as above. The new and changed acceptance
  tests, all with mutants (each mutant applied alone must turn the named test red):
  - SO2 (changed) Missing Origin, and `Origin: null` with no `Sec-Fetch-*` headers, are `403`
    with no `cookies()`, `createClient` or `signOut` call, as before.
  - SO10 `Origin: null` with `Sec-Fetch-Site: same-origin` and `Sec-Fetch-Mode: navigate`:
    `303` to exactly `${APP_ORIGIN}/signin`, `signOut({ scope: "local" })` called once for a
    signed-in user, every `sb-*` cookie ends expired (the SO1/SO9 expectations). Mutant: drop
    the null branch -> SO10 red.
  - SO11 `Origin: null` is `403` with no Supabase call, no `cookies()` call and no `Set-Cookie`
    for each of: no `Sec-Fetch-*`; Site only; Mode only; Site `cross-site`, `same-site`, `none`,
    `Same-Origin`, `same-origin, same-origin`, empty; Mode `cors`, `no-cors`, `same-origin`,
    `websocket`, `Navigate`, empty; and a valid `Sec-Fetch-*` pair with a non-`null` wrong
    Origin (`https://evil.example`, `Null`, `NULL`, ` null`). Mutants, each red in SO11: accept
    `null` with no Fetch Metadata check; check only Site; check only Mode; case-insensitive or
    `includes`/`startsWith` comparison; do the null check after `cookies()` or `createClient`.
  - SO12 A session with a `.100` chunk (and a `.2`, `.10`, `.99`) is fully expired in SO4 and
    SO9: every name from the request and from the store gets `Max-Age=0` and the 1970
    `Expires`. Mutant S06: restrict the chunk suffix to one or two digits -> SO12 red.
  - SO13 Cookies whose names merely contain or end like an auth name (`mysb-ref-auth-token`,
    `not_sb-x`, `xsb-1`, `theme`, `sb`, `sb-`, `sb-ref/evil`) are neither expired by the route
    nor listed in any `Set-Cookie`, on both the store path and the response fallback. Mutants
    S07: drop the `^` anchor, and drop the `$` anchor -> SO13 red.
  - SO14 (tests/auth-signout-policy.test.ts, policy to route) Reads the real
    `Referrer-Policy` value from the headers `withSecurityHeaders` adds (expects `no-referrer`),
    derives the `Origin` a browser sends for a same-origin form POST under that policy per the
    Fetch spec (`null`), and sends exactly the headers a real Chrome navigation sends (`Origin:
    null`, `Sec-Fetch-Site: same-origin`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest:
    document`) to the real route handler: `303`. Mutant: remove the null branch -> SO14 red.
  - DI2 (tests/hub-vote-delete-input.test.ts) `parseVoteDeleteInput` rejects a UUID with a
    trailing suffix (`<uuid>x`, `<uuid>-1`, `<uuid>\n`), a leading prefix, and a UUID with extra
    hex characters. Mutant I04: drop the end anchor of the UUID pattern -> DI2 red (also drop
    the start anchor -> DI2 red).
  - SC4 (tests/hub-settings-double-click.test.ts) In `SettingsControls`, the busy ref is
    cleared in a `finally` on every path. A test where the awaited helper rejects (not only
    returns `ok: false`) for Remove and for the confirmed Reset: the first click sends one
    request and shows the failure text or none, and a later click sends exactly one more
    request. Mutants: clear the ref only after the await; clear it only on success -> SC4 red.
  - BR4 (scripts/verify-signout-browser.mjs, real browser) A production build (`next build`,
    `next start`) with a local fake Supabase auth server (127.0.0.1, no real service, throwaway
    keys that are never printed) and the Playwright Chromium the existing fixture harness
    already uses. The script sets a signed-in session cookie set (including a chunked cookie),
    opens `/settings`, clicks ACCOUNT, clicks Sign out in the page, and asserts: the browser
    sent `Origin: null` with `Sec-Fetch-Site: same-origin` and `Sec-Fetch-Mode: navigate` (read
    from the request the server saw); the response was `303` to `${APP_ORIGIN}/signin`; the
    browser jar has no `sb-*` cookie left; the fake server saw one `logout` call; and a
    following `GET /` redirects to `/signin` (no session). It repeats the click from `/archive`.
    It also asserts two foreign-page cases. (1) A form POST from a page on another origin of
    the SAME site (another port on the same host), once with the page's default referrer policy
    and once with a `no-referrer` policy, is `403` with no `logout` call, no `Set-Cookie` and
    the session intact. (2) A form POST from a truly cross-site page (another host name)
    carries no `SameSite=Lax` cookie, so the middleware answers exactly `307` to
    `${APP_ORIGIN}/signin` with no `Set-Cookie`, no `logout` call and the session intact. The
    script refuses to run (exits non-zero, before any build or server start) if any `.env*`
    file other than `.env.example` exists at the repository root, so a real `.env.local` can
    never be loaded into the test. It writes a short, secret-free log to
    `verify/hub-settings/signout-browser.txt` (steps, status codes and cookie names only, never
    cookie values or keys). The script exits non-zero on any failed assertion. If Playwright
    Chromium is not installed, install nothing and stop and report.
- Done criteria add: SO10 to SO14, DI2, SC4 exist and pass; BR4 passes on the final head and its
  log is committed; every mutant above is killed by its test; the PR body table is unchanged
  apart from the commit pin.

## Design

### Identity and data rules (every new read or write)
- Pages call `requireMatt()` before any read. Route handlers check Origin, then identity on
  the server (`getUser()`, never `getSession()` alone), before any body read or DB call.
- Every `taste_votes` read or delete filters `.eq("user_id", user.id)` with the id from
  `getUser()`. RLS is the second gate, not the only one.
- `user_id` is never taken from a body, query, header or cookie.
- Editions are read as Matt through the Supabase client (RLS). The service-role taste reader
  (`getTasteReader`) is not used by any page in this PR.
- Every date/slot pulled from the DB is passed through `parseEditionParams` before it is put
  in a URL; a row that fails is skipped.
- Nothing request-derived is logged (no email, ids, body, cookies, DB error text). Errors log a
  fixed code only.
- No `dangerouslySetInnerHTML`. Email, headlines and handles render as text.

### Links and redirects (no open redirect)
- Every link this PR adds is a fixed same-origin path: `/`, `/archive`,
  `/archive?slot=morning|evening`, `/settings`, `/e/<validated date>/<validated slot>`.
- `/` redirects to `appUrl("/e/<date>/<slot>")` for the newest edition (date descending,
  evening before morning), or to `appUrl("/archive")` when there is none, the read fails, or
  the newest row fails `parseEditionParams` (then `/archive`; it does not try older rows).
- `/auth/signout` always redirects to exactly `appUrl("/signin")`. It ignores any `next`,
  `redirect`, `returnTo` query or form field and the Referer, Host and X-Forwarded-* headers.

### POST /auth/signout
1. Fail closed: if `APP_ORIGIN` does not parse or `ALLOWED_EMAIL` is blank, `403`.
2. Origin must equal `parseAppOrigin(APP_ORIGIN)` exactly. Missing, `null`, or different
   (scheme, host, port, trailing slash, case) is `403`. No Supabase call before this.
3. `createClient()` then `getUser()`. If there is a user (allowlisted or not), call
   `supabase.auth.signOut({ scope: "local" })`. If there is none, skip the sign-out call.
4. Answer `303` with `Location: appUrl("/signin")`, `Cache-Control: no-store` and the usual
   security headers, whether or not the sign-out call threw. Never `500`.
5. Every other method (GET, HEAD, PUT, PATCH, DELETE, OPTIONS) answers `405` with
   `Allow: POST` and never calls Supabase, so a prefetch or link can never sign the reader out.
6. The Sign out control is a `<form method="post" action="/auth/signout">` with a button.
   Never a link.
7. No middleware or route-policy change: `/auth/signout` stays a gated page route, so a
   signed-out POST is sent to `/signin` by the middleware as today.

### DELETE /api/votes
Order is part of the contract:
1. Rate limit: `checkVoteRateLimit(request.headers)`, the existing per-IP vote limiter built
   from the limiter factory in `src/lib/publish/rate-limit.ts`. POST and DELETE share one
   bucket (60 a minute per IP). Limited: `429 {"error":"rate_limited"}` with `Retry-After`.
2. Origin + identity: `requireMattApi(request)` (unchanged). `403`/`401` as it returns.
3. Body: `readJsonBody(request, VOTE_BODY_MAX_BYTES)` (content type, size, JSON).
4. Strict shape via `parseVoteDeleteInput` in `src/lib/taste/vote-delete-input.ts`. Exactly one
   of `{"id": "<uuid>"}` (lower or upper case canonical UUID) or `{"all": true}`. Anything else
   is `400 {"error":"invalid_body"}`: both keys, neither, extra keys (including `user_id`),
   `all` not exactly `true`, a non-UUID id. Non-object JSON keeps `readJsonBody`'s own `400`.
5. Delete as Matt:
   - by id: `.from("taste_votes").delete({ count: "exact" }).eq("id", id).eq("user_id", user.id)`.
     Zero rows deleted is `404 {"error":"not_found"}` (same answer for "not yours" and
     "doesn't exist").
   - all: `.from("taste_votes").delete({ count: "exact" }).eq("user_id", user.id)`.
     Zero rows is still `200`.
6. `200 {"deleted": <n>}`, `Cache-Control: no-store`, security headers. DB error or throw:
   `500 {"error":"server_error"}` with the fixed log code `taste_vote_store_error`.
7. The `Allow` header on the remaining 405 stubs becomes `POST, DELETE`.

### Settings page data
- Own votes from the last 30 days (by `updated_at`), as Matt, with `.eq("user_id", user.id)`,
  joined to their edition (date, slot, payload) to get the headline, kicker and handles.
  Counts, sections and handles come from `buildTasteSummary` in `src/lib/taste/summary.ts`
  (unchanged). The recent list keeps each vote's `id` so Remove can target it.
- A failed votes read still renders the page, with zero counts and the line
  `Taste taps could not be loaded.` Never a 500.
- Sign-in method label from `user.app_metadata.provider`: `google` -> `Google`,
  `email` -> `Email link`, anything else -> `Signed in`.

### Settings client controls
- One small client component. Remove sends `fetch("/api/votes", { method: "DELETE",
  headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
  credentials: "same-origin" })`. On `200` the row leaves the list and the counts refresh
  (`router.refresh()`); on anything else it shows `Could not remove that tap.`
- Reset: first click shows `Confirm reset` and `Cancel` in place. Only `Confirm reset` sends
  `{ "all": true }`. `Cancel` sends nothing. On failure: `Could not reset taste taps.`

### Look
Cream paper, serif headlines, small-caps kickers, ink double rules and outlined buttons from
`edition.css`, as in the Gemini boards. Thin screens, no new fonts, no icons library.

## Acceptance tests
Each test below must exist under its ID, fail on the code it guards when that code is mutated
as described, and pass on the final head.

### Sign out (tests/auth-signout-route.test.ts)
- SO1 Valid Origin + signed-in user: `signOut({ scope: "local" })` called once; `303`,
  `Location` exactly `${APP_ORIGIN}/signin`, `Cache-Control: no-store`, security headers.
- SO2 Missing Origin, `Origin: null`, and each of `https://evil.example`, APP_ORIGIN with a
  trailing slash, a different port, `http` vs `https`, upper-cased host: `403`, `createClient`
  never called, `signOut` never called. Mutant: drop the Origin check -> SO2 fails.
- SO3 Blank `ALLOWED_EMAIL` or unparseable `APP_ORIGIN`: `403`, no Supabase call.
- SO4 No user (`getUser` returns null or an error): no `signOut` call, `303` to `/signin`.
- SO5 `signOut` throws: still `303` to `/signin`, nothing logged with request data.
- SO6 GET, HEAD, PUT, PATCH, DELETE, OPTIONS: `405`, `Allow: POST`, no Supabase call.
  Mutant: export GET as the POST handler -> SO6 fails.
- SO7 A request with `?next=https://evil.example`, a form field `next=//evil.example`, a
  Referer and `X-Forwarded-Host: evil.example` still redirects to exactly `${APP_ORIGIN}/signin`.

### Delete votes (tests/votes-delete-route.test.ts)
- VD1 When the vote limiter is exhausted, DELETE gets `429` with `Retry-After` and
  `requireMattApi`/`createClient` are never called. POST and DELETE share the bucket (30 POST +
  30 DELETE, then the 61st request of either kind is `429`). Mutant: drop the limiter call ->
  VD1 fails.
- VD2 Bad or missing Origin: `403`, no body read, no DB call.
- VD3 Signed out: `401`. Signed in but not allowlisted: `403`. No DB call either way.
- VD4 `{"id": <uuid>}` deletes from `taste_votes` with BOTH `.eq("id", id)` and
  `.eq("user_id", <getUser id>)`; answers `200 {"deleted":1}`. Mutant: drop the `user_id`
  filter -> VD4 fails.
- VD5 `{"all": true}` deletes with `.eq("user_id", <getUser id>)` and no other filter;
  answers `200 {"deleted":n}`, including `n = 0`. Mutant: drop the filter -> VD5 fails.
- VD6 Each bad object body is `400 {"error":"invalid_body"}` with no DB call: `{}`,
  `{"id":..,"all":true}`, `{"all":false}`, `{"all":"true"}`, `{"all":1}`, `{"id":"1"}`,
  `{"id":"not-a-uuid"}`, `{"id":<uuid>,"user_id":"<other uuid>"}`. Non-object JSON (`[]`,
  `null`, `"x"`) is `400` with whatever error code `readJsonBody` already returns for it
  (today `invalid_json`), also with no DB call.
- VD7 Wrong content type `415`, body over `VOTE_BODY_MAX_BYTES` `413`, broken JSON `400`, as
  `readJsonBody` already answers.
- VD8 By-id delete that removes zero rows (another user's id or unknown id): `404
  {"error":"not_found"}`.
- VD9 DB error result and thrown error: `500 {"error":"server_error"}`; `console.error` called
  only with `taste_vote_store_error`.
- VD10 The user id used in the delete is the one from `getUser()`, even when the body, query
  string and an `x-user-id` header carry another id.
- VD11 GET/PUT/PATCH/OPTIONS/HEAD stay `405` with `Allow: POST, DELETE`. The existing
  `tests/taste-votes-route.test.ts` POST suite passes unchanged.

### Delete input (tests/hub-vote-delete-input.test.ts)
- DI1 `parseVoteDeleteInput` accepts exactly the two shapes above and rejects each bad body in
  VD6, plus a UUID with surrounding spaces and a UUID with braces.

### Home redirect (tests/home-redirect.test.ts)
- HR1 `requireMatt` runs before any read (signed out -> redirect to `/signin`, no editions
  query).
- HR2 Newest edition (date desc, evening before morning on the same date) -> `Location`
  exactly `${APP_ORIGIN}/e/<date>/<slot>`.
- HR3 No editions, a DB error, or a thrown read -> `${APP_ORIGIN}/archive`.
- HR4 Newest row with a bad date or slot (`//evil.example`, `2026-11-27/../../x`,
  `https://evil.example`, `morning?x=1`) -> `${APP_ORIGIN}/archive`. Mutant: skip
  `parseEditionParams` -> HR4 fails.

### Folio strip and account menu (tests/hub-folio.test.ts)
- HF1 The `caughtUp` wordmark is a link with `href="/"` exactly.
- HF2 `ARCHIVE` links to `/archive`. On an edition page with an earlier edition, the hop links
  to `/e/<date>/<slot>` of the nearest earlier one; with none, there is no hop.
- HF3 The account menu is a `<details>` with a `<summary>`; it contains the email as text, the
  method label (`Google`, `Email link`, `Signed in` per provider), and links `/`, `/archive`,
  `/settings`.
- HF4 Sign out is a `<form method="post" action="/auth/signout">` with a submit button; no
  `<a>` points at `/auth/signout`.
- HF5 An email like `<img src=x onerror=alert(1)>@x.com` renders escaped (no `<img` element in
  the markup).

### Edition page and pager (tests/edition-page.test.ts, tests/hub-pager.test.ts)
- EP1 Previous is the nearest earlier edition and Next the nearest later one, ordering by date
  then morning before evening (Nov 27 evening's previous is Nov 27 morning; Nov 27 morning's
  previous is Nov 26 evening).
- EP2 Newest edition: no Next link; shows `Next edition at <time>` from `nextEditionAt`, or no
  Next text when it is absent.
- EP3 Oldest edition: no Previous link. `All editions` always links to `/archive`.
- EP4 Adjacent rows with a bad date or slot are skipped, never linked.
- EP5 Existing edition-page tests (CL1 and the rest) still pass; the vote read still filters
  `user_id`.

### Archive (tests/archive-page.test.ts)
- AR1 `requireMatt` before any read.
- AR2 Rows group by date, newest first, under month headings; each date row has a Morning and
  an Evening cell; edition cells link to `/e/<date>/<slot>` and show `editionTitle`.
- AR3 `?slot=morning` shows only morning cells, `?slot=evening` only evening cells; `x`,
  `MORNING`, an array value and `<script>` all mean ALL. The active filter is marked
  (`aria-current="page"`).
- AR4 Latest banner shows the newest edition's date, slot and lead headline and links to it.
- AR5 Newest date with morning but no evening: the evening cell says `Arrives at <time>` from
  the newest payload's `nextEditionAt`; with no `nextEditionAt` it shows no arrival text. An
  older date missing a slot says `No evening edition` / `No morning edition`. Mutant: use
  "Arrives" on every missing slot -> AR5 fails.
- AR6 Only dates that have an edition appear (fixture with a gap day: the gap day is absent).
- AR7 Empty -> `No editions yet.`; read error -> `The archive could not be loaded.`
- AR8 Rows with a bad date or slot are skipped.

### Settings (tests/settings-page.test.ts)
- ST1 `requireMatt` before any read. The `taste_votes` read filters `.eq("user_id", user.id)`.
  Mutant: drop it -> ST1 fails.
- ST2 Blocks render in the order Schedule, Taste taps, Sections, Account, with ids `schedule`,
  `taste`, `sections`, `account`, and the rail links to each anchor.
- ST3 Schedule shows `Morning · 6:30 AM CT` and `Evening · 6:30 PM CT` and contains no
  `<input>`, `<select>` or `<button>`.
- ST4 Taste taps shows total, more and less for the last 30 days, top handles, and at most 20
  recent taps newest first, each with a Remove control bound to that vote's id.
- ST5 Sections lists the six section keys with 30-day more/less counts, `ALWAYS ON` for Front
  Page and `INCLUDED` for the others, and contains no `<input>`, `<select>` or toggle button.
- ST6 Account shows the email, the method label and the sign-out form from HF4.
- ST7 Votes read error or throw: page renders, counts are zero, `Taste taps could not be
  loaded.` shows.

### Settings client controls (tests/hub-settings-controls.test.ts)
The repo has no DOM test library and this PR adds no dependency, so the client component keeps
its request and confirm logic in exported plain functions that the component calls, and the
tests drive those functions with a fake `fetch`.
- SC1 `removeTasteTap(id, fetchImpl)` sends exactly one `DELETE /api/votes` with body
  `{"id":"<that id>"}`, `Content-Type: application/json`, `credentials: "same-origin"`.
- SC2 The reset confirm state: from `idle`, the first press moves to `confirming` and sends
  nothing; `Cancel` returns to `idle` and sends nothing; `Confirm reset` calls
  `resetTasteTaps(fetchImpl)`, which sends exactly one DELETE with `{"all":true}`. The rendered
  markup in `confirming` shows `Confirm reset` and `Cancel`. Mutant: send on the first press ->
  SC2 fails.
- SC3 A non-200 answer makes the helpers report failure, and the component's failure text is
  `Could not remove that tap.` / `Could not reset taste taps.`

### Fixture harness and browser check (scripts/render-hub-fixture.*)
- BR1 The harness renders, from fixture data only (no network, no Supabase, no env), the
  edition page with folio strip and pager, the account menu open, `/archive` (with a pending
  evening and a gap day), and `/settings` (with the reset confirm open), at 1440 and 390.
- BR2 At 390 every page has `document.documentElement.scrollWidth <= 390` and every menu link
  and button is at least 44px tall.
- BR3 Full-page PNGs in `verify/hub-settings/`: `edition-1440.png`, `edition-390.png`,
  `menu-1440.png`, `menu-390.png`, `archive-1440.png`, `archive-390.png`,
  `settings-1440.png`, `settings-390.png`.

## Done criteria
- Every test above exists under its ID and passes; `npm run lint`, `typecheck`, `test`,
  `build` and the X-write guard pass in CI on the final head.
- Mutation check: each named mutant applied one at a time turns its test red; all reverted.
- No hosted DB migration, no new dependency, no new env var, no file outside the lane.
- Before/after table in the PR body: main vs PR at 1440 and 390 for the edition page, archive
  and settings (settings "before" is the 404), plus the account menu open.
- Plain-text pass done on the spec, commit messages, PR title and body.
- PR stays a draft until Security clears the exact final commit.

## Standing rules
Never print or echo `.env` or keys. Check identity on the server before any read or write.
Build to the acceptance tests above. No force-push, amend or `--no-verify`. No code comments
about workarounds, TODOs or narration. Keep the PR a draft. caughtUp is read-only on X.
