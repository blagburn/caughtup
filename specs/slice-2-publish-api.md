# Slice 2: publish API, schema validation, idempotency, nonce CSP

Status: LOCKED spec (Engineering, Nov 20 2026). Build to these acceptance tests. Nothing outside the file lane below.

## Standing rules (verbatim)
never print or echo .env or keys, check the owner on the server before any read or write, build to the written acceptance tests, keep the PR a draft until Security clears the exact final commit.
No force-push, no amend, no `--no-verify`. Strictly read-only on X; nothing posts, likes, follows, or DMs. Matt's data stays private (noindex plus auth everywhere). Never put tokens, keys, passwords, or connection strings in chat, PR bodies, comments, logs, test fixtures, or committed files.

## Scope
`POST /api/editions` is how caughtUp's 6:30 routines publish an edition. It authenticates with a bearer token, validates the body against `edition.schema.json` (schemaVersion 1) plus the extra rules below, assigns the A/B style, and stores the edition and its story rows in Supabase. `/archive` lists stored editions (title, date, slot, style). Full edition rendering is slice 3; `/e/[date]/[slot]` stays the slice 1 placeholder.

Also in this slice (Security's slice 2 requirements): nonce-based CSP, anchored middleware matcher, Secure cookie flag independent of an http `APP_ORIGIN`, body size limit, photo/source URL allowlists.

## Environment (server-only; never `NEXT_PUBLIC_`; never logged)
- `CAUGHTUP_PUBLISH_TOKEN`: the bearer token (64 hex chars in production). If unset or shorter than 64 chars, every POST returns 401 (fail closed; raised from 32 by specs/publish-rate-limit.md).
- `CAUGHTUP_PUBLISHER_DB_URL`: Postgres connection string for the dedicated `caughtup_publisher` role through the Supabase transaction pooler (port 6543). Least privilege instead of the service-role key (no service-role key anywhere in the app). If unset, a request that passes auth and validation returns `503 {"error":"unavailable"}`.
- Existing: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `ALLOWED_EMAIL`, `APP_ORIGIN`.
- `.env.example` and README list the two new names with empty values only.

## A. `POST /api/editions` (`src/app/api/editions/route.ts`, `runtime = "nodejs"`, `dynamic = "force-dynamic"`)
Processing order is part of the contract. Each step runs only if every earlier step passed.

1. **Auth first.** Before reading, parsing, or touching the body or content type:
   - The `Authorization` header must be exactly `Bearer <token>` (scheme compared case-insensitively, one space, token has no whitespace).
   - Compare with `crypto.timingSafeEqual` on SHA-256 digests of the presented and expected tokens (equal-length buffers; no early return on length, no `===` on the token).
   - Missing header, wrong scheme, wrong token, empty token, or missing/short `CAUGHTUP_PUBLISH_TOKEN` -> `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer`. The body stream is never read (`request.bodyUsed === false`), and the response is identical for every 401 cause.
2. **Content type.** Media type must be `application/json` (case-insensitive), optional `charset=utf-8` param only. Anything else, or missing -> `415 {"error":"unsupported_media_type"}`.
3. **Size.** Max body 131072 bytes (128 KiB). `Content-Length` over the limit -> `413 {"error":"payload_too_large"}` without reading the body. The body is then read as a stream with a running byte cap; crossing the cap aborts the read -> 413 (covers a missing or lying `Content-Length`). Empty body -> 400 `invalid_json`.
4. **JSON.** UTF-8 decode (fatal on invalid UTF-8) and `JSON.parse`; failure -> `400 {"error":"invalid_json"}`. Top level must be an object.
5. **Schema.** Validate with Ajv (2020-12 draft build, `ajv/dist/2020`) + `ajv-formats`, `allErrors: true`, `strict: true`, against a byte-for-byte copy of `/workspace/caughtup-web/edition.schema.json` committed at `src/lib/publish/edition.schema.json`. Failure -> `400 {"error":"validation_failed","issues":[{"path","message"}...]}`: at most 20 issues, `path` is the JSON Pointer of the instance, `message` is Ajv's message; submitted values are never echoed.
6. **Extra rules** (same 400 shape, `path` points at the field):
   - `date` is a real calendar date (`2026-02-30`, `2026-13-01` rejected).
   - `nextEditionAt` is after `publishedAt`.
   - Section `key`s are unique in the edition; story `key`s are unique across the whole edition.
   - `photo.url`: at most 500 chars, matches `^https://pbs\.twimg\.com/[A-Za-z0-9_\-./%?=&]+$`, contains no `..` segment, no `\`, and `new URL()` gives protocol `https:`, hostname exactly `pbs.twimg.com`, empty username/password/port. So `javascript:`, `data:`, `http:`, `https://pbs.twimg.com.evil.com/`, `https://pbs.twimg.com@evil.com/`, `https://pbs.twimg.com:444/`, `//pbs.twimg.com/` are all rejected.
   - Every `href`/`sourceUrl` already must match the schema's anchored x.com/twitter.com status pattern; additionally `new URL()` hostname is exactly `x.com` or `twitter.com`.
   - Every string field rejects C0 control characters except `\n` (U+000A), DEL (U+007F), C1 controls (U+0080–U+009F), U+2028/U+2029, and bidi controls (U+202A–U+202E, U+2066–U+2069).
7. **Style.** `style = dayNumber % 2 === 0 ? "A" : "B"`, where `dayNumber = Date.UTC(y, m-1, d) / 86400000` for the edition's `date` (pure function of the date: morning and evening of the same date always share it; consecutive dates alternate; e.g. 2026-11-20 -> B, 2026-11-21 -> A). If the body includes `style` and it differs -> `409 {"error":"style_mismatch"}`.
8. **Store (one transaction, as `caughtup_publisher`).** The stored `payload` is the validated body with `style` removed (style lives in the column).
   - If an edition with the same `(date, slot)` exists: stored payload jsonb-equal to the new one -> `200 {url, style}` (no writes); otherwise -> `409 {"error":"conflict"}`. Published editions never change.
   - Else, repeat check: any story `key` that appears in `stories` for an earlier edition (earlier date, or same date and morning before evening) must have `newSince`; otherwise `400 validation_failed` with path `/sections/i/stories/j/newSince`.
   - Else insert `editions(date, slot, style, published_at, next_edition_at, payload, reads_used default 0)` with `on conflict (date, slot) do nothing`; if the insert lost a race, re-read and answer 200/409 as above. Insert one `stories` row per story (`section_key`, `story_key`, `position` = 0-based order within its section). -> `201 {url, style}`.
   - `url` = `${APP_ORIGIN}/e/${date}/${slot}` (relative `/e/...` if `APP_ORIGIN` is invalid).
   - Any DB error -> `500 {"error":"server_error"}`; log only a fixed code (no payload, token, header, or connection string).
9. Every response from this route: JSON, `Cache-Control: no-store`, all security headers (`withSecurityHeaders`).
10. `GET`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD` -> `405 {"error":"method_not_allowed"}` with `Allow: POST` (no auth needed, no body read).

## B. Database (`supabase/migrations/20261121000000_slice2_publisher.sql`, plus pgTAP `supabase/tests/publisher.test.sql`)
- `create role caughtup_publisher nologin noinherit nobypassrls` (idempotent; the migration never sets a password or LOGIN; the hosted role gets LOGIN + password out of band, never committed).
- `alter role caughtup_publisher set statement_timeout = '5s'`.
- Grants: `usage on schema public`; `select, insert on public.editions, public.stories`. Nothing else: no ratings, finish_answers, `private` schema, auth schema, functions beyond defaults.
- RLS (already enabled + forced): policies `editions_publisher_select`/`_insert` and `stories_publisher_select`/`_insert` `to caughtup_publisher` with `using (true)` / `with check (true)`.
- The slice 1 immutability triggers still block UPDATE/DELETE/TRUNCATE for this role.
- pgTAP proves: publisher can insert + select editions/stories; cannot update/delete/truncate them; cannot select/insert ratings or finish_answers; cannot read `private.allowlist`; `anon` and `authenticated` still cannot insert editions; the role has no BYPASSRLS.

## C. Server DB client (`src/lib/db/publisher.ts`)
- `import "server-only"`. Uses the `postgres` package with `prepare: false` (transaction pooler), `ssl: "require"`, `max: 1`, short idle timeout, lazily created from `CAUGHTUP_PUBLISHER_DB_URL`. Never imported from client components. Store logic sits behind an interface (`EditionStore`) so route tests use a fake store.

## D. Archive (`src/app/archive/page.tsx`)
- Still `requireMatt()` first, reads with Matt's session (RLS), newest first (date desc, evening before morning), limit 200.
- Each row: link `/e/{date}/{slot}` with text `{date} · {slot}`, the edition title (the first story headline of the first section, or "Untitled edition"), and `style {A|B}`. Text only; React escaping; no `dangerouslySetInnerHTML` anywhere.

## E. Nonce CSP (middleware + `src/lib/csp.ts`)
- Middleware makes a fresh nonce per request (16 random bytes, base64) and sets it on the request (`x-nonce` and `Content-Security-Policy` request headers, so Next stamps its scripts) and on the response.
- Page/HTML policy: `default-src 'self'; script-src 'self' 'nonce-{n}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://pbs.twimg.com; font-src 'self'; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests`. `'unsafe-eval'` only when `NODE_ENV === "development"`. No `'unsafe-inline'` in script-src.
- `/api/*` responses: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`.
- Every HTML response carries exactly one `Content-Security-Policy` header; every `<script>` in the HTML has `nonce` equal to the header's nonce; two requests get different nonces. Pages that need the nonce render dynamically (no prerendered HTML with a stale or missing nonce).
- Static assets excluded from middleware get the static restrictive CSP from `next.config` only if that does not produce a second CSP header on HTML responses.

## F. Middleware matcher anchoring
- Exclusions are anchored: only `/_next/static/...`, `/_next/image` (exact path, query allowed), `/favicon.ico` (exact), `/robots.txt` (exact) skip middleware. `/robots.txt.evil`, `/robots.txtx`, `/favicon.ico.html`, `/favicon.icox`, `/_next/staticx`, `/_next/imagex`, `/_next/image/x` all run middleware (so they are auth-gated). Test with `unstable_doesMiddlewareMatch` from `next/experimental/testing/server` (or an equivalent exact regex test of the exported matcher).

## G. Secure cookie flag (`src/lib/supabase/cookie-options.ts`)
- `secure = NODE_ENV === "production" || APP_ORIGIN is https`. In production it is always true, even if `APP_ORIGIN` is `http://...`, missing, or invalid. Only non-production with an http origin gets `secure: false`.

## H. Non-code checks (reported in the PR, no code)
- Vercel production branch is `main`.
- `CAUGHTUP_PUBLISH_TOKEN` and `CAUGHTUP_PUBLISHER_DB_URL` set for production and preview (report set + length only).

## Acceptance tests (Vitest unless noted)
AT-1 401s: missing header; `Basic x`; `Bearer` with no token; `Bearer  <token>` (two spaces); wrong token; correct-length wrong token; token with a trailing space; `CAUGHTUP_PUBLISH_TOKEN` unset; set but 31 chars. All return identical 401 body + `WWW-Authenticate: Bearer`, and `bodyUsed === false` (use a body stream that throws if read).
AT-2 Timing-safe compare: the token check calls `timingSafeEqual` (spy) on equal-length digests for both short and long wrong tokens; source has no `===`/`!==` comparison against the token.
AT-3 Auth before everything: a request with a bad token AND wrong content type AND oversized body -> 401 (not 415/413).
AT-4 415: `text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`, missing content type, `application/json; charset=latin1`. Accepted: `application/json`, `Application/JSON; charset=UTF-8`.
AT-5 413: `Content-Length: 131073` (body not read); streamed body of 131073 bytes with no Content-Length; lying small Content-Length with a larger stream.
AT-6 400 `invalid_json`: empty body, `{`, invalid UTF-8 bytes, top-level array, `null`.
AT-7 400 `validation_failed` (one test each, asserting the issue path): missing each required top-level field; `schemaVersion: 2`; extra top-level field; extra story field (e.g. `html`); `slot: "noon"`; bad date pattern; 3 sections; 7 sections; 6 stories in a section; 0 sources; 4 sources; headline 141 chars; summary 481 chars; bad story key `Bad_Key`; handle without `@`; `readsUsed: 61`; non-date-time `publishedAt`; 21+ errors are capped at 20 issues; no submitted value appears in the response body.
AT-8 URL injection (400): photo url `javascript:alert(1)`, `data:image/png;base64,AAAA`, `http://pbs.twimg.com/media/a.jpg`, `https://pbs.twimg.com.evil.com/a.jpg`, `https://pbs.twimg.com@evil.com/a.jpg`, `https://pbs.twimg.com:444/a.jpg`, `https://pbs.twimg.com/../a.jpg`, `https://pbs.twimg.com/a.jpg\n`, 501-char url; source href `https://evil.com/x/status/1`, `https://x.com/u/status/1?x=javascript:`, `javascript://x.com/u/status/1`, `https://x.com.evil.com/u/status/1`.
AT-9 Text injection (400): headline containing U+0000, U+0007, U+007F, U+0085, U+2028, U+202E, U+2066. `<script>alert(1)</script>` in a headline is accepted as text (React escapes it) and the archive renders it escaped (AT-17).
AT-10 Extra rules (400): `2026-02-30`; `nextEditionAt` equal to `publishedAt`; duplicate section key; duplicate story key across two sections.
AT-11 Style: pure function examples (2026-11-20 B, 2026-11-21 A, 2027-01-01, 2028-02-29, 1970-01-01 A); morning and evening same date equal; `style` in body matching -> accepted; mismatching -> 409 `style_mismatch`.
AT-12 Created: valid edition, empty store -> 201 `{url: "<APP_ORIGIN>/e/<date>/<slot>", style}`; the store received payload without `style`, one story row per story with correct `section_key`/`position`.
AT-13 Idempotent replay: same payload again -> 200, same body, no second insert; same payload with keys in a different order -> 200; same payload plus a matching `style` field -> 200.
AT-14 Conflict: same `(date, slot)`, one headline changed -> 409 `conflict`, stored edition unchanged; concurrent insert race (store reports conflict on insert) -> re-read path returns 200 or 409 correctly.
AT-15 Repeat key: story key seen in an earlier edition without `newSince` -> 400 with `/sections/i/stories/j/newSince`; with `newSince` -> 201; same key only in a LATER edition -> no newSince needed.
AT-16 Store failures: DB throws -> 500 `server_error`, and the logged text contains neither the token nor the connection string nor payload text; `CAUGHTUP_PUBLISHER_DB_URL` unset -> 503 after auth + validation.
AT-17 Archive: renders title/date/slot/style per row from a fake Supabase client; newest first; "Untitled edition" when no stories; `<script>` headline is escaped; still redirects to /signin without Matt (existing behavior).
AT-18 Methods: GET/PUT/PATCH/DELETE/OPTIONS/HEAD -> 405 with `Allow: POST`, security headers, no-store.
AT-19 Headers: every route response (201/200/400/401/409/413/415/500) has `X-Robots-Tag` noindex, `Cache-Control: no-store`, API CSP.
AT-20 CSP: middleware response for `/signin` and `/archive` has one CSP with `'nonce-` and `'strict-dynamic'`, `default-src 'self'`, no `'unsafe-inline'` in script-src; two requests -> different nonces; request header `x-nonce` forwarded; `'unsafe-eval'` absent when NODE_ENV=production. Build check (manual/browser gate): `next build && next start -p 3107`, curl `/signin` -> exactly one CSP header and every `<script` tag has the matching nonce.
AT-21 Matcher: the paths in section F behave as listed; `/_next/static/chunks/a.js`, `/robots.txt`, `/favicon.ico`, `/_next/image?url=x` are excluded.
AT-22 Cookie: production + `http://` origin -> secure true; production + missing origin -> true; development + http -> false; development + https -> true.
AT-23 pgTAP (`supabase test db` in CI): section B list.
AT-24 No X writes: `scripts/check-no-x-writes.sh` still passes; no secret-looking literal (64-hex, `postgres://` with password) in the repo.
AT-25 Live (gates, not CI): on the Vercel preview, publish one clearly labeled test edition via the box helper -> 201, replay -> 200, changed headline -> 409, bad token -> 401; signed-out `/archive` -> 307 /signin; headers show nonce CSP; with Matt's session the archive lists the test edition (screenshots 1440 and 390).

## Locked file lane
- `specs/slice-2-publish-api.md`
- `src/app/api/editions/route.ts`
- `src/lib/publish/**` (new: auth, body reader, validation, style, store interface, `edition.schema.json`)
- `src/lib/db/publisher.ts` (new)
- `src/lib/csp.ts` (new), `src/lib/security-headers.ts`, `src/lib/http.ts`, `middleware.ts`, `next.config.ts`, `src/app/layout.tsx`
- `src/lib/supabase/cookie-options.ts`
- `src/app/archive/page.tsx`, `src/lib/editions.ts`
- `supabase/migrations/20261121000000_slice2_publisher.sql` (new), `supabase/tests/publisher.test.sql` (new)
- `tests/**` (new files; update `tests/editions-route.test.ts`, `tests/security-headers.test.ts`, `tests/middleware*.test.ts`, `tests/next-config.test.ts`, `tests/supabase-cookies*.test.ts` only where this spec changes behavior)
- `package.json`, `package-lock.json` (add only `ajv`, `ajv-formats`, `postgres`, `server-only`)
- `.env.example`, `README.md` (env names only)
Anything else needs Engineering's OK first.

## Done
CI 6/6 green on one head; mutation check kills every mutant in the publish path; deep security review CLEAR; browser gate PASS with evidence; Grok xhigh APPROVE on the exact head; PR stays draft until Security clears that head.
