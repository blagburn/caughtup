# Taste taps: review cleanup

Status: locked (Nov 27, 2026). Matt approved this PR on Nov 27 at 1:56 PM CT.
Base: main at f5d458c. Branch: `t3/taste-cleanup`.

## Goal
Close the non-blocking review nits left on taste taps: scope the page's vote read to the
signed-in user, fix the summary wording in `specs/taste-taps.md`, add the tests Security's
mutants showed were missing, and rate-limit `POST /api/votes` per client IP.

## In scope
1. Edition page vote read filters on `user_id` as well as `edition_id`, the same way the
   delete path in `POST /api/votes` does, so it no longer relies on RLS alone.
2. `specs/taste-taps.md` says "headline cut to 140" in two places (the reader section and U6).
   Replace both with the real rule: kicker capped at 40 and headline at 140 Unicode code points
   (not UTF-16 units), after the control strip and whitespace collapse, then `trimEnd()` so the
   cut never leaves a trailing space.
3. Tests that kill the six mutants Security's suite caught and ours did not (V10, D01, D02, D03,
   U02, T06 below).
4. Per-IP fixed-window rate limit on `POST /api/votes`, built on the existing limiter in
   `src/lib/publish/rate-limit.ts`.

## Out of scope
- A separate read token for `GET /api/taste` (needs a new secret from Matt).
- The per-section uniqueness change on `taste_votes` (needs a hosted migration).
- X sign-in, and every nit from the Google sign-in PR.
- Any DB change, migration, new dependency, new env var, or UI change.
- Any change to the publish or taste GET limits, or to which bucket `GET /api/taste` uses.

## Files touched (the lane)
- `specs/taste-cleanup.md` (this file), `specs/taste-taps.md`
- `src/app/e/[date]/[slot]/page.tsx`
- `src/app/api/votes/route.ts`
- `src/lib/publish/rate-limit.ts`
- `tests/edition-page.test.ts`, `tests/taste-votes-route.test.ts`, `tests/taste-route.test.ts`,
  `tests/taste-summary.test.ts`, `tests/publish-rate-limit.test.ts`, `tests/setup.ts`
- `tests/taste-reader.test.ts` (new), `tests/votes-rate-limit.test.ts` (new)
- `tests/CONTRACT-taste.md` (only to list the new tests)

A change outside this list stops and asks first.

## Design

### 1. Page vote read
In `src/app/e/[date]/[slot]/page.tsx`, take `user` from the existing `requireMatt()` result and
add `.eq("user_id", user.id)` to the `taste_votes` read next to `.eq("edition_id", edition.id)`.
Nothing else on the page changes: a failed read still means nothing shows pressed.

### 4. Vote rate limit
- `src/lib/publish/rate-limit.ts` gains a small factory for a fixed-window limiter with its own
  bucket map, limit, window, and key cap. The publish limiter is built from it. Every existing
  export (`PUBLISH_RATE_LIMIT`, `PUBLISH_RATE_WINDOW_MS`, `MAX_TRACKED_KEYS`, `clientKey`,
  `checkPublishRateLimit`, `resetPublishRateLimitForTests`,
  `trackedPublishRateLimitKeysForTests`) keeps its name and behaviour, and the existing
  publish rate-limit tests pass unchanged.
- New exports from the same file: `VOTE_RATE_LIMIT = 60`, `VOTE_RATE_WINDOW_MS = 60_000`,
  `checkVoteRateLimit(headers)`, `resetVoteRateLimitForTests(clock?)`. The vote limiter has its
  own buckets (capped at `MAX_TRACKED_KEYS`), so votes and publishing never use up each other's
  budget. Client key is the same `clientKey(headers)`.
- Why 60 a minute: Matt taps a handful of stories per edition and may change his mind on a few,
  so a real session stays well under 20 a minute. 60 leaves room for fast toggling while capping
  a runaway client or script at one write a second per IP.
- `POST /api/votes` calls `checkVoteRateLimit(request.headers)` first, before Origin, identity,
  content type, or body. A limited request answers `429 {"error":"rate_limited"}` with
  `Retry-After: <whole seconds left, at least 1>`, `Cache-Control: no-store` and the usual
  security headers. It never reads the body and never calls `requireMattApi` or Supabase.
- Every POST counts, whatever its result. Other methods keep answering 405 and are not counted.
- In memory per server instance, best effort, resets on a cold start: the same accepted
  trade-off as the publish limiter.
- Option A: the votes limit counts only requests that reach the handler. Signed-out traffic
  stops at the middleware with a 401 as before and is not counted. The middleware and the route
  policy are unchanged.
- `tests/setup.ts` resets the vote buckets before every test, next to the publish reset.
- Add a short "Rate limit" paragraph to the `POST /api/votes contract` in `specs/taste-taps.md`
  with the numbers above.

## Acceptance tests
Each test named here must fail on the code it guards when that code is mutated as described,
and pass on the final head.

### Page vote read (tests/edition-page.test.ts)
- CL1 `taste_votes` read filters `user_id` equal to the signed-in user's id and `edition_id`
  equal to the edition's id. Mutant: drop `.eq("user_id", user.id)` -> CL1 fails.

### Votes route (tests/taste-votes-route.test.ts)
- V10 The edition lookup filters on both `date` and `slot` from the request. Mutant: drop
  `.eq("slot", input.slot)` -> V10 fails.

### Reader (tests/taste-reader.test.ts, new; mocks the `postgres` module, no DB)
- D01 The reader SQL text never mentions `user_id` (and never `select *` or `v.*`). Mutant:
  `select v.user_id, v.vote, ...` -> D01 fails.
- D02 `readRecentVotes(7)` passes exactly 7 as the only bound value, inside
  `make_interval(days => ...)`. Mutant: `${days * 1000}` -> D02 fails.
- D03 The client is created with `ssl: "require"` (plus `prepare: false`). Mutant: `ssl: false`
  -> D03 fails.
- D04 Unset or blank `CAUGHTUP_PUBLISHER_DB_URL` -> `getTasteReader()` returns null and
  `postgres` is never called.

### Summary (tests/taste-summary.test.ts)
- U02 A headline and kicker containing C0 controls (U+0000-0008, U+000E-001F), DEL, C1
  controls (U+0080-009F except U+0085) and bidi controls (U+202A-202E, U+2066-2069) come out
  with all of them removed and the words intact. Mutant: drop
  `.replace(DISALLOWED_TEXT_CONTROLS, "")` -> U02 fails.
- U9 Caps count code points: a 141-code-point headline made of emoji cuts to 140 code points
  with no lone surrogate; a 41-code-point kicker cuts to 40; a cut that lands on a space leaves
  no trailing space.

### Taste GET (tests/taste-route.test.ts)
- T06 `days=07`, `days=007`, `days=0`, `days=00030`, `days=+7`, `days=7.0`, `days=1e1` -> 400
  `invalid_input`, reader not called. Mutant: `DAYS_PATTERN = /^[0-9]+$/` -> T06 fails.

### Vote rate limit (tests/votes-rate-limit.test.ts and tests/taste-votes-route.test.ts)
- R1 60 POSTs from one IP inside 60 s are not limited; the 61st answers 429
  `{"error":"rate_limited"}` with `Retry-After`, `Cache-Control: no-store` and the API security
  headers.
- R2 A limited request never reads the body, never calls `requireMattApi`/`getUser`, and never
  calls Supabase.
- R3 With a fake clock, `Retry-After` is the whole seconds left in the window (at least 1), and
  the first request after the window ends is allowed again.
- R4 Different IPs (`x-real-ip`, then first `x-forwarded-for` entry) get separate buckets.
- R5 Votes and publishing are independent: 60 vote POSTs do not limit `POST /api/editions`,
  and 10 publish POSTs do not limit `POST /api/votes`.
- R6 Every POST counts, including 401, 403, 400 and 413 answers. GET, PUT, PATCH, DELETE,
  OPTIONS and HEAD answer 405 and are not counted.
- R7 The vote bucket map stays at or under `MAX_TRACKED_KEYS`.
- Existing publish rate-limit tests pass unchanged.

## Done criteria
- Every acceptance test above exists, fails on main (or on the named mutant), and passes on head.
- `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` pass; CI green on the
  exact head.
- Mutation check: each named mutant (CL1, V10, D01, D02, D03, U02, T06, plus dropping the
  vote limiter call, and raising `VOTE_RATE_LIMIT`) is killed by the new tests; sources
  restored after each.
- `specs/taste-taps.md` no longer says "headline cut to 140" and describes the 40/140
  code-point caps, `trimEnd()`, and the vote rate limit.
- Before/after table in the PR body: failing output on main (or the mutant) next to passing
  output on head, for each item.
- Plain-text pass on commit messages, PR title and body, and docs.
- PR stays a draft labeled `t3` until Security clears the exact final commit.

## Standing rules
Never print or echo .env or keys, check identity on the server before any read or write, build
to the written acceptance tests, keep the PR a draft until Security clears the exact final
commit. No code comments about workarounds, TODOs or narration. No force-push, amend, or
`--no-verify`. Bot PR comments start with "agent:". caughtUp is read-only on X. No hosted DB
writes or migrations.
