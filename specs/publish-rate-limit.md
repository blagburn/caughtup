# Publish API: rate limit + 64-char token minimum

Status: locked (Nov 24, 2026). Scope chosen by Matt: only the two cheap fixes so
editions can start publishing; every other Security hardening item is deferred.

## Scope (file lane)
- `src/lib/publish/rate-limit.ts` (new)
- `src/lib/publish/auth.ts` (minimum length 32 -> 64)
- `src/app/api/editions/route.ts` (call the limiter first)
- tests: `tests/publish-rate-limit.test.ts` (new), `tests/editions-route.test.ts`,
  `tests/publish-auth.test.ts`, `tests/publish-fixtures.ts`, `tests/setup.ts` (new,
  resets buckets before every test), `vitest.config.ts` (registers the setup file)
- docs: `README.md`, `specs/slice-2-publish-api.md`, `tests/CONTRACT-slice2.md`
  (the 32 -> 64 wording only)

Out of scope: no DB change, no migration, no new dependency, no env var, no
change to any other route, no other hardening item.

## A. Rate limit on POST /api/editions
1. Fixed window per client IP: at most `PUBLISH_RATE_LIMIT = 10` requests per
   `PUBLISH_RATE_WINDOW_MS = 60_000` ms. The 11th request in the same window
   answers `429 {"error":"rate_limited"}` with `Retry-After: <whole seconds left,
   at least 1>`, `Cache-Control: no-store`, and the usual security headers.
2. It runs first, before auth, the content type, or the body. A limited request
   never reads the body and never touches the store. Every POST counts
   (good token, bad token, or invalid body), so token guessing and floods are
   both capped.
3. Client IP = `x-real-ip` (set by Vercel), else the first entry of
   `x-forwarded-for`, else the shared bucket `"unknown"`. Values are trimmed and
   capped at 64 chars before use as a key. Nothing request-derived is logged.
4. Memory stays bounded: at most `MAX_TRACKED_KEYS = 5_000` buckets. When full,
   expired buckets are dropped first; if still full, the oldest bucket is evicted.
5. Counters live in memory per server instance (best effort, resets on a cold
   start). That is the accepted trade-off for Hobby with no DB change; an
   optional Vercel WAF rule can add an edge-wide limit later without code.
6. Other methods keep answering 405 and are not counted.

## B. Token minimum length
1. `MIN_PUBLISH_TOKEN_LENGTH = 64`. A server token that is unset, shorter than
   64 chars, or contains whitespace fails closed: every POST answers 401.
2. Production already uses a 64-char token, so nothing changes for the routine.

## Acceptance tests (all in `npm run test`)
- AT-RL1: 10 POSTs from one IP in a window pass through to normal handling; the
  11th answers 429 with `{"error":"rate_limited"}`, `Retry-After` between 1 and
  60, and `Cache-Control: no-store`.
- AT-RL2: the 429 happens before auth: with a bad token, requests 1-10 answer
  401 and request 11 answers 429; the store is not called on a limited request.
- AT-RL3: a different IP has its own bucket (still allowed when the first IP is
  limited); `x-real-ip` wins over `x-forwarded-for`; first XFF entry is used.
- AT-RL4: after the window passes (fake clock), the same IP is allowed again.
- AT-RL5: the bucket map never exceeds `MAX_TRACKED_KEYS`.
- AT-RL6: GET and other methods still answer 405 and do not consume the budget.
- AT-TL1: `MIN_PUBLISH_TOKEN_LENGTH` is 64; a 63-char server token fails closed
  even when the presented token matches; a 64-char token is accepted.

## Done
- CI green on the PR head (lint, typecheck, unit, build, no-x-writes, rls).
- Grok xhigh review on the exact head; Security clears the exact head.
