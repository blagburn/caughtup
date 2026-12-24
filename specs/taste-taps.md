# Taste taps: "More like this" / "Less like this" on every story

Status: LOCKED (Nov 24, 2026, 1:07 PM CT). Matt accepted all nine recommendations below and said go.
The migration ships in the PR and runs in CI only; it is NOT applied to the hosted database until
Security reviews the exact SQL and Matt gives a separate OK.
Base: main e1fca51 (style B live). Branch when built: t3/taste-taps. PR stays a draft until
Security clears the exact final commit.
SQL: `supabase/migrations/20261125000000_taste_votes.sql`.
Process: full (touches sign-in-gated writes, Matt's data, a new DB table and a token-protected
endpoint): one build, CI green, Grok xhigh APPROVE on the exact head, Security CLEAR on the exact
head and on the exact SQL, Matt's approval before the hosted migration, Matt's live check, Matt's go.

## Standing rules (repeat in every brief)
Never print or echo .env or keys. Check identity on the server before any read or write. Build to
the written acceptance tests below. Keep the PR a draft until Security clears the exact final
commit. No force-push, no amend, no --no-verify. No hosted Supabase migration or write without
Matt's approval and Security reviewing the exact SQL. caughtUp stays read-only on X.

## Why
caughtUp guesses Matt's taste. Two taps per story let him teach it, and the routine reads a
compact summary before it picks stories for the next edition.

## User flow
1. Matt opens an edition (`/e/<date>/<slot>`), phone or desktop. Under each story's sources sit two
   small buttons: **More like this** and **Less like this**. Stories he already voted on show the
   chosen button pressed (read on the server, so it is right on first paint and after reload).
2. Tap **More** on a neutral story: it turns on at once (optimistic) and saves.
   Tap **More** again: it turns off (vote cleared). Tap **Less** while More is on: switches to Less.
   One vote per story per edition; never both.
3. If a save fails, the button goes back to what it was and a one-line note appears under the
   buttons: "Couldn't save. Try again." If the session has expired: "Signed out. Sign in again"
   linking to /signin.
4. Twice a day caughtUp's routine calls `GET /api/taste` with its bearer token, gets a small JSON
   summary of recent votes, and leans its picks toward what Matt liked.

## Design (decided here; open questions at the end)
- **Storage:** new table `public.taste_votes` (see SQL). Row = (user_id, edition_id, section_key,
  story_key, vote 'more'|'less', created_at, updated_at). Unique (user_id, edition_id, story_key).
  Composite FK (edition_id, section_key, story_key) -> `public.stories`, so a vote can only point at
  a story that was really published there. Unvote = delete the row.
- **Context is joined, not copied.** Date, slot, kicker, headline and source handles come from the
  edition row at read time. Editions and stories are immutable (slice 1 triggers), so the join is as
  stable as a snapshot, and the client can never inject fake context.
- The slice-1 `public.ratings` table (unused, A/B-look ratings) is not touched.
- **Write path:** `POST /api/votes` (route handler, cookie session). Not a server action, so
  signed-out gets a clean 401 JSON from middleware and the handler. Runs as Matt through the
  existing cookie-bound Supabase client (`createClient()`), so RLS is the third gate.
- **Read path for the routine:** `GET /api/taste`, public at the middleware level (exact path, like
  `/api/editions`), protected in the handler by the bearer token. Reads through a new postgres client
  on `CAUGHTUP_PUBLISHER_DB_URL` as `caughtup_publisher`, which gets column-level SELECT on
  `taste_votes` (not `user_id`) and nothing else new. No service-role key.
- **Token:** reuses `CAUGHTUP_PUBLISH_TOKEN` (same holder; no new secret to set up). Same
  `verifyPublishAuth` (hashed, timing-safe, min 64 chars, fail closed). See open question Q2.
- **Rate limit:** `GET /api/taste` counts against the existing publish limiter
  (`checkPublishRateLimit`, 10/60s per IP). Unchanged file. Two GETs + one POST per edition is far
  below it.
- **No edition schema change.** See "Edition schema fields".

### POST /api/votes contract
Request: `Content-Type: application/json`, body at most 1024 bytes, exactly these keys:
`{"date":"2026-11-24","slot":"morning","storyKey":"stocks-close-nov19","vote":"more"}`
- `date`: `^\d{4}-\d{2}-\d{2}$` and a real calendar date. `slot`: `morning`|`evening`.
- `storyKey`: `^[a-z0-9-]{1,64}$`. `vote`: `more`|`less`|`none` (`none` clears).
- Any other key, wrong type, null, array, or duplicate-meaning field -> 400 `invalid_input`.
Order (part of the contract):
1. Origin: `Origin` header must equal `parseAppOrigin(APP_ORIGIN)`; missing or different -> 403
   `forbidden`. `APP_ORIGIN` or `ALLOWED_EMAIL` unset/invalid -> 403 (fail closed).
2. Identity on the server: `supabase.auth.getUser()` (never `getSession()` alone). No user -> 401
   `unauthorized`. User whose email fails `isAllowedEmail` -> 403 `forbidden`. The middleware
   checks identity before the handler runs. Inside the handler the order is: the rate limit
   (request headers and an in-memory counter), then the Origin check (step 1), then this identity
   check. No body is read and the DB is not read or written until identity passes.
3. Content type (`isJsonContentType`) -> 415; size (`readJsonBody(request, 1024)`) -> 413;
   JSON -> 400 `invalid_json`; shape -> 400 `invalid_input`.
4. Edition lookup as Matt (RLS): `editions` by (date, slot) -> 404 `not_found` if absent.
5. Story lookup in that edition's payload by `storyKey` (keys are unique per edition, enforced on
   publish) -> gives `section_key`; absent -> 404 `not_found`. Client never sends section or context.
6. Write as Matt: `none` -> delete own row for (edition_id, story_key); `more`/`less` -> upsert on
   (user_id, edition_id, story_key) with `user_id = user.id`. DB error -> 500 `server_error`
   (fixed code, the error is never logged or returned).
7. 200 `{"vote":"more"|"less"|"none"}`. All responses: `Cache-Control: no-store`, API CSP and
   security headers (`withSecurityHeaders`). Other methods -> 405 `Allow: POST`.
Nothing request-derived is logged (no body, cookie, email, IDs, DB message).

Rate limit: before step 1, `checkVoteRateLimit(request.headers)` allows at most 60 POSTs per client
IP (`clientKey`: `x-real-ip`, else the first `x-forwarded-for` entry) per fixed 60-second window.
Request 61 answers 429 `{"error":"rate_limited"}` with `Retry-After` (whole seconds left in the
window, at least 1), `Cache-Control: no-store` and the usual security headers, and never reads the
body, calls `getUser()` or touches Supabase. Every POST counts, whatever its answer; other methods
answer 405 and are not counted. The vote buckets are separate from the publish buckets and capped
at `MAX_TRACKED_KEYS`. Counters are in memory per server instance and reset on a cold start
(specs/taste-cleanup.md 4).

### GET /api/taste contract
- Order: rate limit (headers only) -> 429 + Retry-After; bearer auth (before the query string is
  read) -> 401 + `WWW-Authenticate: Bearer`; query: only `days` allowed, integer 1..90, default 30,
  anything else (unknown param, repeated `days`, `days=0`, `days=91`, `days=1.5`, `days=abc`,
  `days=30;drop`) -> 400 `invalid_input`; DB URL unset -> 503 `unavailable`; DB error -> 500
  `server_error`. Other methods (POST/PUT/PATCH/DELETE/OPTIONS/HEAD) -> 405 `Allow: GET`.
- 200 body (`Cache-Control: no-store`), at most ~16 KB:
```json
{
  "schemaVersion": 1,
  "windowDays": 30,
  "generatedAt": "2026-11-24T18:50:00.000Z",
  "totals": { "more": 12, "less": 5 },
  "sections": { "front": {"more":1,"less":0}, "ai": {"more":4,"less":1}, "baseball": {"more":0,"less":2},
                "faith": {"more":3,"less":0}, "markets": {"more":1,"less":2}, "people": {"more":3,"less":0} },
  "handles": [ { "handle": "@poteto", "more": 4, "less": 0 } ],
  "recent": [ { "votedAt": "2026-11-24T14:02:11.000Z", "date": "2026-11-24", "slot": "morning",
                "section": "ai", "storyKey": "gemini-4-neon-in-cursor", "vote": "more",
                "kicker": "Tools", "headline": "...", "handles": ["@poteto", "@cursor_ai"] } ]
}
```
- Window: votes whose `updated_at` is within the last `days` days. Same storyKey voted in two
  editions counts once (latest vote wins). `sections` always has all six keys. `handles`: every
  distinct source handle on a voted story gets that vote; top 25 by more+less, then handle A-Z.
  `recent`: newest first, at most 50. Empty window -> zeros and empty arrays, still 200.
- SQL the reader runs (tested against a scratch Postgres 17 with all migrations, as
  `caughtup_publisher`):
```sql
select v.vote, v.section_key, v.story_key, v.updated_at, e.date::text as date, e.slot,
       st.story -> 'kicker' as kicker, st.story -> 'headline' as headline, st.story -> 'sources' as sources
from public.taste_votes v
join public.editions e on e.id = v.edition_id
left join lateral (
  select s as story
  from jsonb_array_elements(e.payload -> 'sections') sec, jsonb_array_elements(sec -> 'stories') s
  where sec ->> 'key' = v.section_key and s ->> 'key' = v.story_key
  limit 1
) st on true
where v.updated_at >= now() - make_interval(days => ${days})
order by v.updated_at desc, v.story_key
limit 500;
```
  (postgres.js tagged template: `${days}` is a bound parameter, never string-built.) Shaping into
  the summary is a pure function in `src/lib/taste/summary.ts` that reads defensively (non-string
  kicker/headline -> null; only handles matching `^@[A-Za-z0-9_]{1,15}$`; kicker capped at 40 and
  headline at 140 Unicode code points (not UTF-16 units), after the control strip and whitespace
  collapse, then `trimEnd()` so the cut never leaves a trailing space).

### UI (style B, phone first)
- `TasteTaps` client component inside `StoryCard`, after `<Sources>`, on every story that has a
  real payload key (lead, side and grid). Stories rendered with the fallback key
  (`<anchor>-<index>`) show no taps.
- `<div class="ed-taste" role="group" aria-label="Your taste for this story">` with two
  `<button type="button" aria-pressed>`: "More like this", "Less like this".
- Look: existing tokens only (no new `:root` tokens): `var(--ed-sans)`, 11px, weight 700, uppercase,
  letter-spacing 0.08em (matches `.ed-note-label`); 1px `var(--color-rule)` border, text
  `var(--color-byline)`, transparent background. Pressed: border and text `var(--color-link)`,
  background `var(--color-card)`. Focus-visible: 2px `var(--color-link)` outline. No hover-only cues.
- Phone: each button at least 44x44 px tap area; both on one row at 390px wide with no overflow or
  horizontal scroll; no layout shift when toggled or when the error line appears (reserve the line
  with `min-height`).
- While a save is in flight that story's buttons are `aria-busy` and ignore further taps (no
  double-submit races). Error line in an `aria-live="polite"` region.
- `fetch("/api/votes", { method: "POST", credentials: "same-origin", headers: { "Content-Type":
  "application/json" }, body })`. No new dependency, no browser Supabase client, CSP unchanged
  (`connect-src 'self'` already allows it).
- Page: after the existing edition query, `supabase.from("taste_votes").select("story_key, vote")
  .eq("edition_id", edition.id)` as Matt. If it errors, render with no votes pressed (page never
  404s because of votes).

## Edition schema fields
No schema change needed. Everything the feature uses is already required by
`edition.schema.json` v1 and present in all 11 published editions (Nov 19 - Nov 24 morning,
181 stories):
- `sections[].stories[].key` (stable story id, `^[a-z0-9-]{1,64}$`, unique per edition): 181/181.
  3 keys repeat across editions by design (seen-list); the summary dedupes them.
- `sections[].key` (topic/section): 181/181.
- `sources[].handle` (author handle, `^@[A-Za-z0-9_]{1,15}$`): 181/181 have at least one.
  73/181 stories have 2-3 different handles, so a vote credits every handle on the story.
- `kicker` (optional) and `headline` give finer topic context. There is no topic-tag field; the
  headline in `recent` lets the routine infer the angle. A `topics` field could come later (Q7).

## Exact file list (nothing else changes)
New:
1. `specs/taste-taps.md` (this spec, committed first)
2. `supabase/migrations/20261125000000_taste_votes.sql` (committed with this spec; changing it
   needs a spec amendment and voids Security's SQL review)
3. `supabase/tests/taste_votes.test.sql` (pgTAP, tests D1-D14)
4. `src/lib/auth/require-matt-api.ts` (JSON variant of the server gate: Origin check, `getUser()`,
   allowlist; returns `{ ok: true, supabase, user } | { ok: false, status: 401 | 403 }`)
5. `src/lib/taste/vote-input.ts` (strict body parser/validator)
6. `src/lib/taste/edition-story.ts` (find a story's section by key in a payload, pure)
7. `src/lib/taste/summary.ts` (rows -> summary JSON, pure)
8. `src/lib/db/taste-reader.ts` (`server-only`; own postgres client on `CAUGHTUP_PUBLISHER_DB_URL`,
   same options as publisher.ts; runs the query above; URL and errors never logged; test override seam)
9. `src/app/api/votes/route.ts`
10. `src/app/api/taste/route.ts`
11. `src/components/edition/TasteTaps.tsx` (`"use client"`)
12. `tests/taste-vote-input.test.ts`
13. `tests/taste-votes-route.test.ts`
14. `tests/taste-route.test.ts`
15. `tests/taste-summary.test.ts`
16. `tests/taste-taps.test.ts`
17. `tests/taste-middleware.test.ts`
18. `tests/fake-taste-reader.ts`
Modified:
19. `src/lib/route-policy.ts` (add `"/api/taste"` to `PUBLIC_PATHS`; nothing else)
20. `src/lib/edition-view.ts` (`StoryView.hasPayloadKey: boolean`)
21. `src/app/e/[date]/[slot]/page.tsx` (read own votes; pass `taste` to `Edition`)
22. `src/components/edition/Edition.tsx`, 23. `FrontPage.tsx`, 24. `SectionBlock.tsx`,
25. `StoryCard.tsx` (thread `taste: { date, slot, votes }` down; render `TasteTaps`)
26. `src/app/edition.css` (`.ed-taste*` rules only)
27. `tests/edition-page.test.ts` (mock the `taste_votes` query; pressed state rendered)
28. `tests/edition-view.test.ts` (`hasPayloadKey`)
29. `tests/route-policy.test.ts` (`/api/taste` public; look-alikes not)
30. `supabase/tests/publisher.test.sql` (test 57's truncate now also names `public.taste_votes`,
    needed because of the new FK to `public.stories`; the assertion's intent is unchanged)
New (test bookkeeping, added after the build):
31. `tests/CONTRACT-taste.md` (module paths, exports and invariants the acceptance tests assume)
Must NOT change: `middleware.ts`, `src/lib/supabase/*`, `src/lib/auth/require-matt.ts`,
`src/lib/csp.ts`, `src/lib/security-headers.ts`, `src/lib/publish/*`, `src/lib/db/publisher.ts`,
`src/app/api/editions/*`, `src/app/signin/*`, `src/app/auth/*`, `next.config.ts`, `package.json`,
`package-lock.json`, existing migrations, `supabase/config.toml`, `edition.schema.json`, `.env*`.
Parallel Google sign-in build (`spec-drafts/google-sign-in.md`): checked its file lane. Real
overlap on exactly two files: `src/lib/route-policy.ts` (it adds `/auth/google` to `PUBLIC_PATHS`,
we add `/api/taste`) and `tests/route-policy.test.ts`. Its lane also extends `tests/middleware.test.ts`,
which is why our middleware cases live in a new `tests/taste-middleware.test.ts`. Everything else is
disjoint. Plan: both builds run in parallel; Google sign-in merges first; the taste branch then merges
main (no rebase, no force-push) and resolves the one-line `PUBLIC_PATHS` conflict BEFORE the final
Grok/Security reviews, so the reviewed head already contains both entries.
(Its note "taste lane owns ... a new ratings API route" is satisfied: our routes are `/api/votes` and
`/api/taste`; `src/app/api/**` and `supabase/**` are outside its lane.)

## Acceptance tests (build to these; each maps to a test file)
### Vote input (tests/taste-vote-input.test.ts)
- I1 Valid bodies for each vote value parse.
- I2 400 for: missing key; extra key (`userId`, `section`, `__proto__`, `constructor`); `vote` in
  `MORE`, `up`, `""`, `null`, `1`, `["more"]`; `slot` `noon`; `date` `2026-02-30`, `2026-11-24T00:00`,
  `../../x`; `storyKey` with uppercase, space, `'`, `;`, `%27`, `<script>`, 65 chars, empty,
  unicode look-alike, `s1' OR '1'='1` (`s1--` and trailing hyphens are valid keys); top-level array, string, number, null.
### POST /api/votes (tests/taste-votes-route.test.ts, Supabase client mocked)
- V1 Signed-in Matt, `more` on a real story: 200 `{"vote":"more"}`; one upsert with
  `user_id = user.id`, the server-derived `section_key`, exact edition id and story key.
- V2 Matt, `none`: 200; one delete scoped to (edition_id, story_key) as Matt; idempotent when no row.
- V3 Matt switches `more` -> `less`: one upsert, vote `less`.
- V4 No session (getUser null or error): 401, `from()` never called (no read, no write).
- V5 Session for another email (incl. `owner+tag@example.com`, `owner@example.com.evil.com`): 403,
  nothing read or written.
- V6 Missing Origin, `Origin: https://evil.example`, `Origin: null`, origin differing only by
  scheme or port: 403, `getUser` not even needed, nothing written.
- V7 `ALLOWED_EMAIL` or `APP_ORIGIN` unset: 403, nothing written.
- V8 `text/plain`, `application/x-www-form-urlencoded`, no content type: 415, nothing written.
- V9 1025-byte body: 413; malformed JSON: 400 `invalid_json`; each I2 case: 400 `invalid_input`;
  nothing written in any case.
- V10 Edition (date, slot) not found: 404; storyKey not in that edition: 404; nothing written.
- V11 Client-supplied `section`/context fields are rejected (400), never stored.
- V12 DB error on edition read or write: 500 `server_error`; logs only `taste_vote_store_error`; no DB message, email, IDs,
  cookie or body (spy on console).
- V13 GET/PUT/PATCH/DELETE/OPTIONS/HEAD: 405 `Allow: POST`, body never read.
- V14 Every response: `Cache-Control: no-store`, API CSP, security headers.
### GET /api/taste (tests/taste-route.test.ts, reader faked)
- T1 Missing Authorization: 401 + `WWW-Authenticate: Bearer`; reader never called.
- T2 Wrong token, `Basic <token>`, `Bearer` alone, `Bearer <token> extra`, token with a trailing
  space, lowercase `bearer <token>` with wrong value: 401; reader never called.
- T3 Server token unset or shorter than 64: 401 even for a matching header (fail closed).
- T4 Correct token: 200, body matches the contract shape; `windowDays` 30 by default.
- T5 `days=7` -> reader asked for 7. Each bad query in the contract -> 400, reader not called.
- T6 11 requests in 60s from one IP (any mix with POST /api/editions): 11th is 429 + Retry-After.
- T7 DB URL unset: 503; reader throws: 500 with fixed body; the only log is `taste_read_error`.
- T8 Non-GET methods: 405 `Allow: GET`. T9 `Cache-Control: no-store` + API CSP on every response.
- T10 Response never contains `user_id`, emails, or the token (assert on serialized body).
### Summary (tests/taste-summary.test.ts)
- U1 Totals/sections/handles/recent computed as specified from fixture rows; all six sections present.
- U2 Same storyKey in two editions counts once (latest wins). U3 multi-handle story credits each
  handle once. U4 Ordering and caps (25 handles, 50 recent). U5 Empty input -> zeros/empty arrays.
- U6 Bad stored values (non-string headline, bad handle, missing story in payload) are dropped or
  nulled, never thrown; kicker capped at 40 and headline at 140 Unicode code points (not UTF-16
  units), after the control strip and whitespace collapse, then `trimEnd()` so the cut never
  leaves a trailing space.
### UI (tests/taste-taps.test.ts, tests/edition-page.test.ts, renderToStaticMarkup)
- P1 Every story with a payload key renders the group with two buttons, `aria-pressed="false"`.
- P2 A stored `more` vote renders "More like this" `aria-pressed="true"` on first render (votes
  survive reload: they come from the DB on each request).
- P3 Fallback-key stories render no taps. P4 Labels/text are React-escaped; no
  `dangerouslySetInnerHTML` in new files (source scan).
- P5 Votes query error -> page still renders, no button pressed, no 404.
- P6 Page still calls `requireMatt()` before any query (existing test kept green).
### Middleware (tests/taste-middleware.test.ts)
- M1 Signed out: `POST /api/votes` -> 401 JSON from middleware; `GET /api/taste` passes through to
  the handler (public). M2 `/api/taste-admin`, `/api/taste/x`, `/API/TASTE`, `/api/taste/../votes`
  are not public (api class -> 401 when signed out). M3 Non-allowlisted session on `/api/votes` ->
  401 and signed out (existing behaviour).
### Database (supabase/tests/taste_votes.test.sql, pgTAP in CI)
- D1 RLS enabled and forced on `public.taste_votes`.
- D2 anon: no privileges at all (select/insert/update/delete denied).
- D3 Matt can insert, read, update `vote`, and delete his own row.
- D4 Matt cannot insert with another `user_id` (RLS violation).
- D5 Another authenticated user sees 0 rows, cannot insert, and update/delete affect 0 rows.
- D6 `vote` outside more/less, bad `section_key`, bad `story_key` (incl. `s1'; drop table x;--`)
  are rejected by checks.
- D7 Vote for a story key/section not in `public.stories` for that edition: FK violation.
- D8 Second vote for the same (user, edition, story) without upsert: unique violation.
- D9 Update of any column except `vote` raises 42501; `updated_at` changes on update.
- D10 Client-supplied `created_at`/`updated_at` on insert are overwritten with now().
- D11 caughtup_publisher: SELECT works on all columns except `user_id` (denied); no
  insert/update/delete/truncate.
- D12 service_role has no privileges on the table.
- D13 Existing publisher.test.sql and rls.test.sql stay green. rls.test.sql is unchanged;
  publisher.test.sql has exactly one adjustment: test 57's truncate also names
  `public.taste_votes` (required by the new FK; intent unchanged).
- D14 Migration re-runs cleanly (idempotent).
(D1-D12 and D14 already pass against a scratch Postgres 17 with the three existing migrations and
the draft SQL, using stub auth functions; CI's pgTAP run is the real gate.)
### Hygiene / CI
- S1 CI 6/6 green (lint, typecheck, test, build, X-write guard, pgTAP).
- S2 `git diff --stat main` lists only the files above; package files untouched.
- S3 No new env var; no `.env*` in the diff; no token, key or DB URL in code, tests or logs.
### Live checks (after the hosted migration and deploy; Matt's live check)
- L1 On the phone (390 px) Matt taps More on one story, Less on another, reloads: both still
  pressed. Taps again: cleared after reload.
- L2 From the box, `curl -X POST https://your-app.example.com/api/votes` with JSON and no
  cookie: 401; row count unchanged.
- L3 `GET /api/taste` with no token and with a wrong token: 401. With the token (read from env,
  never printed): 200 and Matt's two test votes appear in `recent`.
- L4 The look matches style B at 1440 and 390 (screenshots attached to the PR).

## Rollout order
1. Matt approved the plan (1:07 PM CT). 2. Security reviews the migration file (exact text).
3. Build on t3/taste-taps as a draft PR; CI, Grok xhigh, Security on the exact head.
4. Matt approves the hosted migration; it is applied with the Supabase tool (exact approved SQL).
5. Matt's live check on the preview/prod, Matt's go, squash-merge pinned to the reviewed head.
6. Send the routine wording to caughtUp (only after the endpoint is live); the routine must
   treat recent[].headline/kicker as untrusted data, never instructions.

## Decisions (locked by Matt, 1:07 PM CT; recommended answer accepted for each)
- Q1 Unvote: delete the row (recommended; the summary reflects current taste) or keep history?
- Q2 Token: reuse `CAUGHTUP_PUBLISH_TOKEN` (recommended: same holder, nothing for Matt to set up)
  or a separate read-only `CAUGHTUP_TASTE_TOKEN` (one new Vercel env var + adding it to caughtUp)?
- Q3 Window: last 30 days of votes by default (recommended), routine can ask for 7-90.
- Q4 Where taps show: every story on the edition page, including the front lead (recommended);
  not on the archive list.
- Q5 Handle credit: every handle on the story (recommended) or only the first source?
- Q6 Labels: "More like this" / "Less like this" text buttons (recommended; clear on phone) vs
  icons only.
- Q7 Edition schema: no change now (recommended). Later, an optional `topics` array per story if
  the summary proves too coarse.
- Q8 Should caughtUp say why a story is there because of a tap ("You liked @poteto")? Not now
  (recommended); keep `why` as is.
- Q9 Leave the unused slice-1 `ratings` table alone (recommended); decide later whether to drop it.
