# Taste Taps Module Contract (`tests/CONTRACT-taste.md`)

This document lists the exact module paths, exported names, types, and behavioral invariants assumed by the taste-taps acceptance tests (`specs/taste-taps.md`). All paths stay strictly inside the spec's locked file list.

Taste cleanup acceptance tests (`specs/taste-cleanup.md`):

- `tests/edition-page.test.ts`: CL1 scopes the vote read by signed-in user and edition.
- `tests/taste-votes-route.test.ts`: V10 checks date and slot filters; R1-R6 cover POST rate limits, early refusal, retry timing, IP buckets, publish independence, and method counting.
- `tests/taste-reader.test.ts`: D01-D04 cover SQL columns, the bound day interval, SSL options, and missing or blank DB configuration with mocked postgres.
- `tests/taste-summary.test.ts`: U02 covers every disallowed control; U9 covers emoji code-point caps and trailing-space trimming.
- `tests/taste-route.test.ts`: T06 rejects noncanonical day values without reading votes.
- `tests/votes-rate-limit.test.ts`: R1 checks the locked constants and 61st request, R3 checks window timing, and R7 checks the bucket map cap.

---

## 1. `src/lib/taste/vote-input.ts`

```ts
import type { Slot } from "@/lib/editions";

export const VOTE_BODY_MAX_BYTES = 1024;
export const VOTE_VALUES = ["more", "less"] as const;
export type VoteValue = (typeof VOTE_VALUES)[number];

export const VOTE_ACTIONS = ["more", "less", "none"] as const;
export type VoteAction = (typeof VOTE_ACTIONS)[number];

export interface ValidatedVoteInput {
  date: string;
  slot: Slot;
  storyKey: string;
  vote: VoteAction;
}

export type ParseVoteInputResult =
  | { ok: true; value: ValidatedVoteInput }
  | { ok: false; error: "invalid_input" };

export function parseVoteInput(input: unknown): ParseVoteInputResult;
```

- Accepts only a plain object with the exact own keys `date`, `slot`, `storyKey`, `vote` (`Object.keys(input).length === 4`). Rejects missing keys and any extra own key (including `userId`, `section`, `__proto__`, `constructor`).
- `date`: string matching `/^\d{4}-\d{2}-\d{2}$/` and a real Gregorian calendar date.
- `slot`: `"morning" | "evening"`.
- `storyKey`: string matching `/^[a-z0-9-]{1,64}$/` (consecutive and trailing hyphens such as `s1--` and `story-key-` are valid).
- `vote`: `"more" | "less" | "none"`.
- Non-object inputs (`null`, `undefined`, arrays, primitives) return `{ ok: false, error: "invalid_input" }`.

---

## 2. `src/lib/taste/edition-story.ts`

```ts
import type { SectionKey } from "@/lib/publish/validate";

export function findStorySection(
  payload: unknown,
  storyKey: string,
): SectionKey | null;
```

- Pure lookup over an edition `payload`: returns the `SectionKey` (`"front" | "ai" | "baseball" | "faith" | "markets" | "people"`) of the section containing a story with `story.key === storyKey`.
- Returns `null` if the payload is malformed, the story key is absent, or the section key is not one of the six valid `SectionKey` values.

---

## 3. `src/lib/taste/summary.ts`

```ts
import type { Slot } from "@/lib/editions";
import type { SectionKey } from "@/lib/publish/validate";
import type { VoteValue } from "@/lib/taste/vote-input";

export const DEFAULT_TASTE_WINDOW_DAYS = 30;
export const MIN_TASTE_WINDOW_DAYS = 1;
export const MAX_TASTE_WINDOW_DAYS = 90;
export const MAX_TASTE_HANDLES = 25;
export const MAX_TASTE_RECENT = 50;
export const MAX_HEADLINE_LENGTH = 140;

export interface TasteVoteRow {
  vote: string;
  section_key: string;
  story_key: string;
  updated_at: Date | string;
  date: string;
  slot: string;
  kicker: unknown;
  headline: unknown;
  sources: unknown;
}

export interface TasteCounts {
  more: number;
  less: number;
}

export interface TasteHandleSummary {
  handle: string;
  more: number;
  less: number;
}

export interface TasteRecentItem {
  votedAt: string;
  date: string;
  slot: Slot;
  section: SectionKey;
  storyKey: string;
  vote: VoteValue;
  kicker: string | null;
  headline: string | null;
  handles: string[];
}

export interface TasteSummary {
  schemaVersion: 1;
  windowDays: number;
  generatedAt: string;
  totals: TasteCounts;
  sections: Record<SectionKey, TasteCounts>;
  handles: TasteHandleSummary[];
  recent: TasteRecentItem[];
}

export function buildTasteSummary(
  rows: readonly TasteVoteRow[],
  options: { windowDays: number; now?: Date },
): TasteSummary;
```

- Pure, defensive reducer: never throws on malformed row values.
- Deduplicates by `story_key` keeping the row with the latest `updated_at` (regardless of input order).
- Drops rows with invalid `vote`, `section_key`, `slot`, `date`, `story_key`, or unparseable `updated_at`.
- `sections` always includes all six `SectionKey` entries initialized to `{ more: 0, less: 0 }`.
- `handles`: credits each distinct valid handle (`/^@[A-Za-z0-9_]{1,15}$/`) on a voted story once per vote; sorted by `(more + less)` desc then `handle` A-Z ascending; capped at 25.
- `recent`: newest `votedAt` (ISO-8601 UTC string) first; capped at 50; non-string or blank `kicker` -> `null`; non-string or blank `headline` -> `null`; string `headline` truncated to 140 characters.

---

## 4. `src/lib/db/taste-reader.ts`

```ts
import "server-only";
import type { TasteVoteRow } from "@/lib/taste/summary";

export interface TasteReader {
  readRecentVotes(days: number): Promise<readonly TasteVoteRow[]>;
}

export function getTasteReader(): TasteReader | null;
export function setTasteReaderForTests(reader: TasteReader | null): void;
export function getTasteReaderOverride(): TasteReader | null;
export function resetTasteReaderForTests(): void;
```

- Must `import "server-only"` at module top.
- `getTasteReader()` returns `null` when `process.env.CAUGHTUP_PUBLISHER_DB_URL` is unset or whitespace-only; otherwise lazily creates its own `postgres` client with the same options as `src/lib/db/publisher.ts` (`prepare: false`, `ssl: "require"`, `max: 1`, `onnotice: false`, `debug: false`).
- Runs the spec's parameterized SQL query with `${days}` bound (never string-interpolated). Never logs the DB URL or error messages.

---

## 5. `src/lib/auth/require-matt-api.ts`

```ts
import type { SupabaseClient, User } from "@supabase/supabase-js";

export type RequireMattApiResult =
  | { ok: true; supabase: SupabaseClient; user: User }
  | { ok: false; status: 401; error: "unauthorized" }
  | { ok: false; status: 403; error: "forbidden" };

export async function requireMattApi(
  request: Request,
): Promise<RequireMattApiResult>;
```

- Checks in strict order:
  1. `ALLOWED_EMAIL` non-empty and `parseAppOrigin(process.env.APP_ORIGIN)` valid; missing/invalid -> `{ ok: false, status: 403, error: "forbidden" }`.
  2. `request.headers.get("origin")` strictly equals `parseAppOrigin(process.env.APP_ORIGIN)`; missing/mismatch -> `{ ok: false, status: 403, error: "forbidden" }` (without calling `createClient()` / `getUser()`).
  3. `supabase = await createClient()` and `supabase.auth.getUser()` (never `getSession()` alone). Missing user, auth error, or thrown exception -> `{ ok: false, status: 401, error: "unauthorized" }`.
  4. `isAllowedEmail(user.email, allowedEmail)` must be true; otherwise `{ ok: false, status: 403, error: "forbidden" }`.

---

## 6. `src/app/api/votes/route.ts`

```ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response>;
export async function GET(request?: Request): Promise<Response>;
export async function PUT(request?: Request): Promise<Response>;
export async function PATCH(request?: Request): Promise<Response>;
export async function DELETE(request?: Request): Promise<Response>;
export async function OPTIONS(request?: Request): Promise<Response>;
export async function HEAD(request?: Request): Promise<Response>;
```

- `POST` order: `requireMattApi(request)` (403/401) -> `readJsonBody(request, 1024)` (415/413/400 `invalid_json`) -> `parseVoteInput(body.value)` (400 `invalid_input`) -> `editions` lookup by `(date, slot)` (404 `not_found`) -> `findStorySection(edition.payload, input.storyKey)` (404 `not_found`) -> write to `taste_votes` (upsert `{ user_id: user.id, edition_id: edition.id, section_key, story_key: input.storyKey, vote: input.vote }` with `{ onConflict: "user_id,edition_id,story_key" }`, or delete scoped to `edition_id` and `story_key`) -> 200 `{ vote }`.
- DB errors -> 500 `{ error: "server_error" }`; nothing request-derived or error-derived is logged.
- Non-POST methods -> 405 `{ error: "method_not_allowed" }` with `Allow: POST` without reading body or calling Supabase.
- Every response sets `Cache-Control: no-store` and `withSecurityHeaders(res)` (`API_CSP` + base security headers).

---

## 7. `src/app/api/taste/route.ts`

```ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response>;
export async function POST(request?: Request): Promise<Response>;
export async function PUT(request?: Request): Promise<Response>;
export async function PATCH(request?: Request): Promise<Response>;
export async function DELETE(request?: Request): Promise<Response>;
export async function OPTIONS(request?: Request): Promise<Response>;
export async function HEAD(request?: Request): Promise<Response>;
```

- `GET` order: `checkPublishRateLimit(request.headers)` (429 `{ error: "rate_limited" }` + `Retry-After`) -> `verifyPublishAuth(request.headers.get("authorization"), process.env.CAUGHTUP_PUBLISH_TOKEN)` (401 `{ error: "unauthorized" }` + `WWW-Authenticate: Bearer`) -> strict query validation (only optional `days` integer `1..90`, default `30`; otherwise 400 `{ error: "invalid_input" }`) -> `getTasteReaderOverride() ?? getTasteReader()` (`null` -> 503 `{ error: "unavailable" }`) -> `readRecentVotes(days)` + `buildTasteSummary(rows, { windowDays: days })` -> 200 JSON.
- Reader init/query throws -> logs fixed code only (never URL, token, or error message) and returns 500 `{ error: "server_error" }`.
- Non-GET methods -> 405 `{ error: "method_not_allowed" }` with `Allow: GET`, without reading body or consuming rate-limit budget.
- Every response sets `Cache-Control: no-store` and `withSecurityHeaders(res)` (`API_CSP` + base security headers).

---

## 8. `src/components/edition/TasteTaps.tsx` & Edition Component Props

```ts
// src/components/edition/TasteTaps.tsx ("use client")
import type { Slot } from "@/lib/editions";
import type { VoteValue } from "@/lib/taste/vote-input";

export interface EditionTasteContext {
  date: string;
  slot: Slot;
  votes: Readonly<Record<string, VoteValue>>;
}

export interface TasteTapsProps {
  date: string;
  slot: Slot;
  storyKey: string;
  initialVote: VoteValue | null;
}

export function TasteTaps(props: TasteTapsProps): JSX.Element;
```

- Renders `<div class="ed-taste" role="group" aria-label="Your taste for this story">` containing two `<button type="button" aria-pressed="true"|"false">` elements with labels `"More like this"` and `"Less like this"`, plus an `aria-live="polite"` error region.
- `src/lib/edition-view.ts`: `StoryView` gains `hasPayloadKey: boolean` (`true` iff the story has a real payload key matching `^[a-z0-9-]{1,64}$`; `false` when the fallback `<anchor>-<index>` key is used).
- `Edition`, `FrontPage`, `SectionBlock`, and `StoryCard` accept optional `taste?: EditionTasteContext` and thread it down; `StoryCard` renders `<TasteTaps>` after `<Sources>` only when `taste` is provided and `story.hasPayloadKey` is `true`.
- `src/app/e/[date]/[slot]/page.tsx`: keeps the `requireMatt()` + `parseEditionParams()` + `editions` query block byte-identical, then queries `supabase.from("taste_votes").select("story_key, vote").eq("edition_id", edition.id)` (failing open to empty votes on error without 404ing) and passes `taste` to `<Edition>`.
