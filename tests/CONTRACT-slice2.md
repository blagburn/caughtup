# Slice 2 Module Contract (`tests/CONTRACT-slice2.md`)

This document defines the exact public seams, module paths, exported signatures, and invariants imported by `tests/*.test.ts` and `supabase/tests/publisher.test.sql` for Slice 2 (`specs/slice-2-publish-api.md`). All paths stay strictly inside the locked file lane.

---

## 1. `src/lib/publish/auth.ts`

```ts
export const MIN_PUBLISH_TOKEN_LENGTH = 64; // raised from 32 by specs/publish-rate-limit.md

export function verifyPublishAuth(
  authorizationHeader: string | null | undefined,
  expectedToken: string | undefined,
): boolean;
```

- Fails closed (`false`) when `expectedToken` is `undefined`, not a string, shorter than `64` characters (`expectedToken.length < 64`), or contains whitespace.
- Parses `authorizationHeader` strictly as `<scheme> <token>`:
  - Scheme is `"bearer"` (compared case-insensitively), followed by **exactly one** ASCII space (`" "`, U+0020), followed by a non-empty `<token>` with **no** leading, trailing, or internal whitespace (`!/\s/.test(token)`).
  - Missing header, wrong scheme, missing space, two spaces, trailing space, tab separator, or empty token returns `false`.
- Compares presented and expected tokens by computing 32-byte SHA-256 `Buffer` digests (`crypto.createHash("sha256").update(token, "utf8").digest()`) and calling `crypto.timingSafeEqual(presentedDigest, expectedDigest)` via the default `crypto` import (`import crypto from "node:crypto"`) so `vi.spyOn(crypto, "timingSafeEqual")` intercepts every token comparison.
- Never short-circuits on `presentedToken.length !== expectedToken.length` and never compares token strings with `===` / `!==`.

---

## 2. `src/lib/publish/body.ts`

```ts
export const MAX_BODY_BYTES = 131_072;

export function isJsonContentType(
  contentType: string | null | undefined,
): boolean;

export type ReadJsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 415; error: "unsupported_media_type" }
  | { ok: false; status: 413; error: "payload_too_large" }
  | { ok: false; status: 400; error: "invalid_json" };

export async function readJsonBody(
  request: Request,
  maxBytes?: number,
): Promise<ReadJsonBodyResult>;
```

- `isJsonContentType(contentType)`:
  - Accepts media type `application/json` (case-insensitive) with either **no** parameters or the single parameter `charset=utf-8` (case-insensitive).
  - Rejects missing/empty header, other media types (`text/plain`, `application/ld+json`, `multipart/form-data`, `application/x-www-form-urlencoded`, etc.), non-UTF-8 charsets (`charset=latin1`, `charset=utf-16`), unknown parameters, or multiple parameters.
- `readJsonBody(request, maxBytes = MAX_BODY_BYTES)`:
  1. Checks `isJsonContentType(request.headers.get("content-type"))` **before** touching the body stream; returns `{ ok: false, status: 415, error: "unsupported_media_type" }` when invalid.
  2. Checks `Content-Length` header if present: if it parses to a byte count `> maxBytes` (or invalid/negative), returns `{ ok: false, status: 413, error: "payload_too_large" }` **without** reading `request.body`.
  3. Reads `request.body` as a byte stream with a running byte counter; as soon as total bytes exceed `maxBytes`, cancels/stops reading further chunks and returns `{ ok: false, status: 413, error: "payload_too_large" }` (handles missing or lying small `Content-Length`).
  4. Empty body (`0` bytes or `request.body === null`) returns `{ ok: false, status: 400, error: "invalid_json" }`.
  5. Decodes UTF-8 with `new TextDecoder("utf-8", { fatal: true })` and parses with `JSON.parse`. Decode error, syntax error, or non-plain-object top-level value (`null`, array, primitive) returns `{ ok: false, status: 400, error: "invalid_json" }`.

---

## 3. `src/lib/publish/validate.ts`

```ts
import type { Slot } from "@/lib/editions";
import type { EditionStyle } from "@/lib/publish/style";

export const SECTION_KEYS = [
  "front",
  "ai",
  "baseball",
  "faith",
  "markets",
  "people",
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const MAX_VALIDATION_ISSUES = 20;

export interface ValidatedSource {
  href: string;
  handle: string;
  title: string;
  postedAt: string;
}

export interface ValidatedPhoto {
  url: string;
  caption: string;
  sourceUrl: string;
}

export interface ValidatedStory {
  key: string;
  kicker?: string;
  headline: string;
  summary: string;
  why: string;
  newSince?: string;
  photo?: ValidatedPhoto;
  sources: ValidatedSource[];
}

export interface ValidatedSection {
  key: SectionKey;
  title: string;
  stories: ValidatedStory[];
}

export interface ValidatedEditionInput {
  schemaVersion: 1;
  date: string;
  slot: Slot;
  publishedAt: string;
  nextEditionAt: string;
  style?: EditionStyle;
  readsUsed?: number;
  sections: ValidatedSection[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: ValidatedEditionInput }
  | { ok: false; issues: ValidationIssue[] };

export function validateEditionPayload(
  input: Record<string, unknown>,
): ValidationResult;
```

- Validates against `src/lib/publish/edition.schema.json` using Ajv 2020-12 (`ajv/dist/2020`) + `ajv-formats` with `{ allErrors: true, strict: true }`.
- Issue formatting:
  - For Ajv `keyword === "required"`, `path` is `${err.instancePath}/${String(err.params.missingProperty)}` (e.g. `"/date"`, `"/sections/0/stories/0/headline"`).
  - For all other Ajv errors (including `additionalProperties`), `path` is `err.instancePath` (e.g. `""` for root extra property, `"/sections/0/stories/0"` for story extra property, `"/slot"`, `"/sections/0/stories/0/headline"`, etc.).
  - `message` is Ajv's static rule message (`err.message ?? "Invalid value"`); submitted values and unknown property names are **never** echoed into `path` or `message`.
- Extra rules (Spec A.6, same `{ path, message }` shape, never echoing submitted values):
  - `date` (when matching `^\d{4}-\d{2}-\d{2}$`) must be a real Gregorian calendar date (`path: "/date"`).
  - `nextEditionAt` (when both timestamps are valid RFC 3339 date-times) must be strictly after `publishedAt` (`Date.parse(nextEditionAt) > Date.parse(publishedAt)`, `path: "/nextEditionAt"`).
  - Section `key`s must be unique within `sections` (`path: "/sections/${i}/key"` on duplicate).
  - Story `key`s must be unique across all sections in the edition (`path: "/sections/${i}/stories/${j}/key"` on duplicate).
  - `photo.url` (`path: "/sections/${i}/stories/${j}/photo/url"`): length `<= 500`, matches `^https://pbs\.twimg\.com/[A-Za-z0-9_\-./%?=&]+$` on the raw string (rejects trailing `\n`), contains no `\` and no `..` path segment (raw or percent-decoded), and `new URL(url)` has `protocol === "https:"`, `hostname === "pbs.twimg.com"`, `username === ""`, `password === ""`, `port === ""`.
  - Every `photo.sourceUrl` (`path: "/sections/${i}/stories/${j}/photo/sourceUrl"`) and `sources[k].href` (`path: "/sections/${i}/stories/${j}/sources/${k}/href"`): matches `^https://(x|twitter)\.com/[A-Za-z0-9_]+/status/\d+$` on the raw string and `new URL()` has `protocol === "https:"`, `hostname === "x.com" || hostname === "twitter.com"`, and empty `username`, `password`, `port`, `search`, `hash`.
  - Every string value in the payload rejects C0 controls except `\n` (`[\u0000-\u0009\u000B-\u001F]`), DEL (`\u007F`), C1 controls (`[\u0080-\u009F]`), line/paragraph separators (`\u2028`, `\u2029`), and bidi controls (`[\u202A-\u202E\u2066-\u2069]`), reporting `path` as that string field's JSON Pointer.
- Caps returned `issues` to at most `20` entries (`issues.slice(0, 20)`).

---

## 4. `src/lib/publish/style.ts`

```ts
export type EditionStyle = "A" | "B";

export function assignEditionStyle(date: string): EditionStyle;
```

- Pure function of `date` (`YYYY-MM-DD`): `dayNumber = Date.UTC(y, m - 1, d) / 86_400_000`; returns `"A"` when `dayNumber % 2 === 0`, otherwise `"B"` (`1970-01-01` -> `"A"`, `2026-11-20` -> `"B"`, `2026-11-21` -> `"A"`).

---

## 5. `src/lib/publish/store.ts` & `src/lib/db/publisher.ts`

```ts
// src/lib/publish/store.ts
import type { Slot } from "@/lib/editions";
import type { EditionStyle } from "@/lib/publish/style";
import type { SectionKey } from "@/lib/publish/validate";

export interface StoryRowInput {
  section_key: SectionKey;
  story_key: string;
  position: number;
}

export interface StoredEdition {
  date: string;
  slot: Slot;
  style: EditionStyle;
  payload: Record<string, unknown>;
}

export interface InsertEditionInput {
  date: string;
  slot: Slot;
  style: EditionStyle;
  published_at: string;
  next_edition_at: string;
  reads_used: number;
  payload: Record<string, unknown>;
  stories: readonly StoryRowInput[];
}

export interface EditionStoreTx {
  findEdition(date: string, slot: Slot): Promise<StoredEdition | null>;
  findEarlierRepeatedKeys(
    date: string,
    slot: Slot,
    storyKeys: readonly string[],
  ): Promise<ReadonlySet<string>>;
  insertEditionIfAbsent(
    input: InsertEditionInput,
  ): Promise<{ inserted: boolean }>;
}

export interface EditionStore {
  withTransaction<T>(fn: (tx: EditionStoreTx) => Promise<T>): Promise<T>;
}

export function setEditionStoreForTests(store: EditionStore | null): void;
export function getEditionStoreOverride(): EditionStore | null;
export function isEarlierEdition(
  a: { date: string; slot: Slot },
  b: { date: string; slot: Slot },
): boolean;
export function jsonEqual(a: unknown, b: unknown): boolean;
```

```ts
// src/lib/db/publisher.ts
import "server-only";
import type { EditionStore } from "@/lib/publish/store";

export function getPublisherStore(): EditionStore | null;
export function resetPublisherStoreForTests(): void;
```

- `isEarlierEdition(a, b)`: `true` iff `a.date < b.date || (a.date === b.date && a.slot === "morning" && b.slot === "evening")`.
- `jsonEqual(a, b)`: deep JSON value equality matching Postgres `jsonb = jsonb` (object key order ignored; array order preserved; numbers/booleans/strings/null exact).
- `src/lib/db/publisher.ts`:
  - Must `import "server-only"` at module top and must never be imported from client components.
  - `getPublisherStore()` returns `null` when `process.env.CAUGHTUP_PUBLISHER_DB_URL` is unset or whitespace-only; otherwise lazily creates a `postgres` client with `{ prepare: false, ssl: "require", max: 1, idle_timeout: ... }` (no service-role key anywhere).

---

## 6. `src/app/api/editions/route.ts`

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

- Strict processing order on `POST`:
  1. `verifyPublishAuth(request.headers.get("authorization"), process.env.CAUGHTUP_PUBLISH_TOKEN)` -> if `false`, returns `401 {"error":"unauthorized"}` with `WWW-Authenticate: Bearer` without reading `request.body`.
  2. `readJsonBody(request)` -> `415` / `413` / `400 invalid_json`.
  3. `validateEditionPayload(rawObject)` -> `400 {"error":"validation_failed","issues":[...]}`.
  4. `style = assignEditionStyle(edition.date)`; if `edition.style !== undefined && edition.style !== style` -> `409 {"error":"style_mismatch"}`.
  5. Resolves store via `getEditionStoreOverride() ?? getPublisherStore()`; if `null` -> `503 {"error":"unavailable"}`.
  6. Strips `style` from stored `payload`, runs `store.withTransaction(async (tx) => ...)`:
     - `existing = await tx.findEdition(date, slot)`: if present, `jsonEqual(existing.payload, payloadWithoutStyle)` -> `200 { url, style: existing.style }`, else `409 {"error":"conflict"}`.
     - `repeated = await tx.findEarlierRepeatedKeys(date, slot, storyKeys)`: if any story in `sections[i].stories[j]` has `repeated.has(story.key)` and `!story.newSince?.trim()`, returns `400 {"error":"validation_failed","issues":[{"path":"/sections/i/stories/j/newSince","message":...}]}` (capped at 20).
     - `res = await tx.insertEditionIfAbsent(...)`: if `{ inserted: true }` -> `201 { url, style }`; if `{ inserted: false }` (concurrent race), re-reads `tx.findEdition(date, slot)` and returns `200` on `jsonEqual` match or `409 {"error":"conflict"}` otherwise.
     - `url` is `appUrl(\`/e/\${date}/\${slot}\`)`.
     - On any store error: logs only a fixed code (never token, header, connection string, error message, or payload) and returns `500 {"error":"server_error"}`.
- `GET`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD` -> `405 {"error":"method_not_allowed"}` with `Allow: POST` (no auth required, body untouched).
- Every response from `/api/editions` has `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow, noarchive`, `Content-Security-Policy: API_CSP`, and all other base security headers.

---

## 7. `src/lib/csp.ts`, `src/lib/security-headers.ts`, `src/lib/http.ts`, `middleware.ts`, `next.config.ts`, `src/app/layout.tsx`

```ts
// src/lib/csp.ts
export const API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
export const STATIC_CSP: string;

export function generateNonce(): string;
export function buildPageCsp(nonce: string, nodeEnv?: string): string;
```

- `generateNonce()` returns 16 cryptographically random bytes encoded as base64.
- `buildPageCsp(nonce, nodeEnv = process.env.NODE_ENV)` builds:
  `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${nodeEnv === "development" ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://pbs.twimg.com; font-src 'self'; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests`.
- `middleware.ts`:
  - `config.matcher` anchors exclusions so only `/_next/static/...`, `/_next/image` (exact path, query allowed), `/favicon.ico` (exact), and `/robots.txt` (exact) skip middleware; `/robots.txt.evil`, `/robots.txtx`, `/favicon.ico.html`, `/favicon.icox`, `/_next/staticx`, `/_next/imagex`, `/_next/image/x` all run middleware.
  - Non-API routes generate a fresh nonce per request, forward `x-nonce` and `content-security-policy` on the request headers (`NextResponse.next({ request: { headers } })`), and set a single `Content-Security-Policy` response header (`buildPageCsp(nonce)`).
  - `/api/*` routes (pass-through and `401` `unauthorizedJson()`) receive `Content-Security-Policy: API_CSP`.
- `next.config.ts`:
  - `/:path*` sets the 6 non-CSP security headers (`X-Robots-Tag`, `Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Permissions-Policy`, `Strict-Transport-Security`) without `Content-Security-Policy` (so HTML responses never get a second CSP header).
  - Static routes excluded from middleware (`/_next/static/:path*`, `/_next/image`, `/favicon.ico`, `/robots.txt`) set `Content-Security-Policy: STATIC_CSP`.
- `src/app/layout.tsx`: renders dynamically (via `export const dynamic = "force-dynamic"` and/or `await headers()`) so HTML responses are never statically prerendered with a missing or stale nonce.

---

## 8. `src/lib/supabase/cookie-options.ts`, `src/lib/editions.ts`, `src/app/archive/page.tsx`

```ts
// src/lib/supabase/cookie-options.ts
export function authCookieOptions(
  appOrigin?: string,
  nodeEnv?: string,
): CookieOptionsWithName;

// src/lib/editions.ts
export const UNTITLED_EDITION = "Untitled edition";
export function editionTitle(payload: unknown): string;
```

- `authCookieOptions(appOrigin = process.env.APP_ORIGIN, nodeEnv = process.env.NODE_ENV)`:
  - `secure = nodeEnv === "production" || (origin !== null && origin.startsWith("https:"))`. Always `true` in production even if `APP_ORIGIN` is `http://...`, missing, or invalid.
- `editionTitle(payload)`:
  - Returns the first story `headline` of the first section (`payload.sections[0]?.stories[0]?.headline`) when it is a non-empty string (`headline.trim().length > 0`), otherwise `"Untitled edition"`.
- `src/app/archive/page.tsx`:
  - Calls `requireMatt()`, queries `editions` (`select("id, date, slot, style, payload")`, `order("date", { ascending: false })`, `order("slot", { ascending: true })`, `limit(200)`), and renders each row with `<Link href={\`/e/\${date}/\${slot}\`}>{date} · {slot}</Link>`, `editionTitle(payload)`, and `style {style}` using React text escaping only (never `dangerouslySetInnerHTML`).
