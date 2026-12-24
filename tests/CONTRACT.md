# Slice 1 Module Contract (`tests/CONTRACT.md`)

This document defines the exact public seams and behavior tested by `tests/*.test.ts` and `supabase/tests/rls.test.sql` for Slice 1 (`specs/slice-1-auth.md`). Implement against these signatures and invariants without modifying the locked spec or weakening tests.

Sign-in cleanup acceptance tests (`specs/signin-wording-cleanup.md`):

- `tests/auth-email-verified.test.ts`: EV1-EV9 (`GET /auth/callback`, mocked client).
  - EV1 a verified Google identity with the allowlisted email -> 307 `/archive`, no `signOut`.
  - EV2-EV4, EV6-EV9 refused -> `signOut` once, 307 `/signin?error=failed`, every session cookie expired: `email_verified` false (EV2); missing, `"true"`, `1` or `null` (EV3); identity email foreign, missing or null (EV4); `identities` missing, null, an object, a string or a number (EV6); two Google identities with one unverified, in either order (EV7); `user_metadata.email_verified: true` over an unverified identity (EV8); a malformed `identities` entry: `null`, `{}`, an array or empty `provider`, a number `provider`, a string entry, an array entry, or a malformed entry after a valid one (EV9).
  - EV5 a magic-link user with only an `email` identity -> 307 `/archive`.
- `tests/auth-pkce-flows.test.ts`: W1, F1-F9 and SX1 (real `@supabase/ssr` and auth-js with a fake fetch, unless noted).
  - W1 (source text): `specs/taste-taps.md` step 2, the `src/app/api/votes/route.ts` header and `src/lib/auth/require-matt-api.ts` drop "Nothing is read or written by the caller". `require-matt-api.ts` names its own checks in order: config, Origin, `getUser()`, allowlist. The rate limit -> Origin -> identity order lives in the votes route header and taste-taps step 2.
  - F1 the server client sets `auth.experimental.appendPkceFlowIdToRedirects: true`; magic-link and Google redirects end in `/auth/callback?sb_flow_id=<flowId>`.
  - F2 / F3 magic link then Google (and the reverse) in one cookie jar: each callback with its own `sb_flow_id` sends its own verifier to the token call and lands on `/archive`.
  - F4 a repeated, different-repeated, `../x`, 7-char, 65-char or `%00` `sb_flow_id` -> 307 `/signin?error=failed`, no exchange and no token call, every request verifier expired.
  - F5 no `sb_flow_id` -> `exchangeCodeForSession(code)` with no options, fixed verifier key.
  - F6 `/auth/google` success leaves a request magic-link slot without a `Set-Cookie` and sets the new slot, the index and the fixed key with `Max-Age=600`.
  - F7 `Sec-Fetch-Site: cross-site` or `same-site` -> 307 `/signin?error=unavailable`, no client, no `signInWithOAuth`, no `Set-Cookie`; `same-origin`, `none` and a missing header start normally.
  - F8 `isSupabaseAuthorizeUrl` accepts only `redirect_to=<origin>/auth/callback?sb_flow_id=<8-64 of [A-Za-z0-9_-]>`; refuses the bare callback, an extra parameter, a repeated or invalid id, another path or origin, and any fragment.
  - F9 PR #7 cleanup still holds after Next finalization: every callback exit expires every request verifier; every `/auth/google` failure expires request and written verifiers.
  - SX1 every refusal after a successful exchange (not allowlisted, unverified Google, malformed identities, `getUser()` error or throw), with `signOut` answering 204, 500 or 429, failing on the network, or throwing, and the session whole or chunked: after Next finalization `sb-<ref>-auth-token` and every `.N` chunk on the request or written by the exchange has one `Set-Cookie` with an empty value and `Max-Age=0` or `Expires` at the epoch, and no session cookie stays in the jar. Success keeps every written session cookie.
  - These replace two older bullets below: 6b's `redirect_to === ${origin}/auth/callback` (now the `?sb_flow_id=` form, F8) and 6c's "Success re-emits the three verifier cookies" (now only the ones this response writes, F6).

---

## 1. `src/lib/allowlist.ts`

```ts
export function normalizeEmail(s: string): string;
export function isAllowedEmail(
  input: string | null | undefined,
  allowed?: string | undefined,
): boolean;
```

- `normalizeEmail(s)` returns `s.trim().toLowerCase()`.
- `isAllowedEmail(input, allowed)`:
  - **Fails closed (`false`)** when `allowed` is `undefined`, empty, or whitespace-only.
  - **Fails closed (`false`)** when `input` is `null`, `undefined`, non-string, empty, or whitespace-only.
  - **Fails closed (`false`)** when `input.length > 254` or `allowed.length > 254` (checked on raw input before trimming so whitespace-padded oversized inputs are also refused).
  - **Fails closed (`false`)** when raw `input` or raw `allowed` contains CR (`\r`), LF (`\n`), NUL (`\0`), any ASCII control character (`[\x00-\x1f\x7f]`), or commas (`,`) — checked **before** `.trim()` so leading/trailing `\r\n` header-injection payloads are refused.
  - **Fails closed (`false`)** when trimmed `input` or trimmed `allowed` contains internal whitespace or does not have a single `@` separating non-empty local and domain parts.
  - Returns `normalizeEmail(input) === normalizeEmail(allowed)` with **zero** Gmail `+` subaddressing folding, `.` dot folding, or Unicode homoglyph/NFKC folding.

---

## 2. `src/lib/safe-next.ts`

```ts
export function safeNextPath(raw: string | null | undefined): string;
```

- Default return value is `"/archive"`.
- Honors `raw` (returning `raw`) **only** when all of the following hold; otherwise returns `"/archive"`:
  1. `typeof raw === "string"` and `raw.length > 0`.
  2. Starts with `"/"`, does **not** start with `"//"`, does **not** start with `"/\\"`, and contains no backslashes (`"\\"`).
  3. Contains no ASCII control characters (`[\x00-\x1f\x7f]`, including `\r`, `\n`, `\t`, `\0`).
  4. Has no URL scheme (e.g. `https://...`, `javascript:...`, `data:...`).
  5. `decodeURIComponent(raw)` succeeds (on `URIError`, return `"/archive"`) and the decoded value **also** starts with `"/"`, does **not** start with `"//"` or `"/\\"`, and contains no `"\\"` or ASCII control characters (so `/%2F%2Fevil.com`, `/%2fevil.com`, `/%5Cevil.com`, `/%0d%0a...` all resolve to `"/archive"`).
  6. Parsing `new URL(raw, "https://caughtup.invalid")` and `new URL(decoded, "https://caughtup.invalid")` both stay on `"https://caughtup.invalid"`, **and** each parsed URL's `pathname` again passes rule 2/3 (so dot segments that collapse to `//`, e.g. `/.//evil.com`, `/..//evil.com`, `/%2e%2e//evil.com`, resolve to `"/archive"`).
  7. (Fix round 1) Raw `raw` is printable ASCII only (`^[\x21-\x7e]+$`: no spaces, controls, or non-ASCII), and `decoded` contains nothing outside `[\x20-\x7e]` (no non-ASCII, no C1 controls U+0080–U+009F). So `/%E2%9C%93`, `/\u0085x`, `/%C2%85x` all resolve to `"/archive"`.
- `/auth/callback` never lets Location construction throw: on any error after the allowlist check it redirects to `${APP_ORIGIN}/archive`; callers who are not signed in still go to `/signin`. Its responses carry `Cache-Control: private, no-cache, no-store, must-revalidate, max-age=0`.

---

## 3. `src/lib/route-policy.ts`

```ts
export type RouteClass = "public" | "page" | "api";
export function classifyPath(pathname: string): RouteClass;
```

- Normalizes dot-segments (`..`, `.`) and strips any query string (`?...`) or fragment (`#...`) before classifying (e.g. `"/_next/../archive"` -> `"/archive"`, `"/signin/../admin"` -> `"/admin"`, `"/api/editions/../secret"` -> `"/api/secret"`, `"/archive?x=1"` -> `"/archive"`).
- Exact public routes (matching exact path or single trailing slash only, case-sensitive):
  - `"/signin"`, `"/signin/"` -> `"public"`
  - `"/auth/callback"`, `"/auth/callback/"` -> `"public"`
  - `"/auth/google"`, `"/auth/google/"` -> `"public"` (`specs/google-sign-in.md` D, AT-G4)
  - `"/api/editions"`, `"/api/editions/"` -> `"public"`
- Prefix tricks are **not** public:
  - `"/signinX"`, `"/signin/extra"`, `"/SIGNIN"`, `"/auth/callback/extra"`, `"/auth/googleX"`, `"/auth/google/x"`, `"/AUTH/google"` -> `"page"`
  - `"/api/editions-admin"`, `"/api/editions/extra"` -> `"api"`
- All other API routes (`normalized === "/api" || normalized.startsWith("/api/")`) -> `"api"`.
- Everything else (`"/"`, `"/archive"`, `"/e/2026-11-20/morning"`, `"/e/x/y"`, `"/admin"`, etc.) -> `"page"`.

---

## 4. `src/lib/signin.ts`

```ts
export interface SignInWithOtpParams {
  email: string;
  options: {
    shouldCreateUser: boolean;
    emailRedirectTo: string;
  };
}

export interface RequestMagicLinkDeps {
  allowedEmail?: string;
  appOrigin?: string;
  headers?: Headers | Record<string, string | undefined>;
  signInWithOtp: (
    params: SignInWithOtpParams,
  ) => Promise<{ data?: unknown; error?: unknown }>;
}

export async function requestMagicLink(
  rawEmail: string | null | undefined,
  deps: RequestMagicLinkDeps,
): Promise<{ message: string }>;
```

- Neutral message (identical on every path):
  `"If that address is on the list, a sign-in link is on its way."`
- Fails closed (0 calls to `signInWithOtp`, returns neutral `{ message }`) when:
  - `deps.allowedEmail` is missing/empty/whitespace, OR
  - `deps.appOrigin` is missing/empty/whitespace or not a valid `http:`/`https:` origin, OR
  - `!isAllowedEmail(rawEmail, deps.allowedEmail)`.
- Builds `emailRedirectTo` strictly from `deps.appOrigin` (`${appOriginWithoutTrailingSlash}/auth/callback`), **never** from `Host`, `X-Forwarded-Host`, or `Origin` headers.
- When allowed, calls `deps.signInWithOtp` once with:
  `{ email: normalizeEmail(rawEmail), options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` } }`.
- Swallows both returned `{ error }` objects and rejected/thrown exceptions from `signInWithOtp`, always resolving to `{ message: "If that address is on the list, a sign-in link is on its way." }`.

```ts
export function signinErrorMessage(
  code: string | string[] | null | undefined,
): string | null;
```

- Google sign-in error code map (`specs/google-sign-in.md` C.1; tested in `tests/google-signin.test.ts` and `tests/signin-page.test.ts`):
  - `"not_allowed"` -> `"That account can't sign in to caughtUp."`
  - `"failed"` -> `"Sign-in didn't finish. Try again."`
  - `"unavailable"` -> `"Google sign-in isn't available right now. Use the email link below."`
  - Anything else (missing, unknown, arrays, oversized, XSS, prototype keys) -> `null`; raw query values are never rendered.

---

## 5. `src/lib/supabase/middleware-client.ts` & `middleware.ts`

```ts
// src/lib/supabase/middleware-client.ts
import type { NextRequest, NextResponse } from "next/server";

export function createMiddlewareClient(req: NextRequest, res: NextResponse): {
  auth: {
    getUser: () => Promise<{
      data: { user: { id?: string; email?: string } | null };
      error: unknown;
    }>;
    signOut: () => Promise<{ error: unknown }>;
  };
};
```

```ts
// middleware.ts (repository root)
import type { NextRequest, NextResponse } from "next/server";

export async function middleware(request: NextRequest): Promise<NextResponse>;
export default middleware;
export const config: { matcher: string[] };
```

- `config.matcher` runs middleware on every path **except** `_next/static`, `_next/image`, `favicon.ico`, and `robots.txt` (do **not** exclude arbitrary image/static extensions like `.png`/`.svg`). Canonical pattern:
  `["/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt).*)"]` (or unescaped dots in `favicon.ico`/`robots.txt`).
- Every response returned by `middleware` (public pass-through, authenticated pass-through, `307` redirect, `401` JSON) sets `X-Robots-Tag: noindex, nofollow, noarchive`.
- Public routes (`classifyPath` === `"public"`) pass through (`NextResponse.next`) with `X-Robots-Tag`.
- Missing/empty `process.env.ALLOWED_EMAIL` or missing/empty/invalid `process.env.APP_ORIGIN` **fails closed** on all non-public routes:
  - `"page"` -> `307` with `Location` pointing to `/signin` (relative `"/signin"` when `APP_ORIGIN` is missing/invalid; `${APP_ORIGIN}/signin` or `"/signin"` when `APP_ORIGIN` is valid — **never** built from `request.url`, `Host`, `X-Forwarded-Host`, or `Origin`).
  - `"api"` -> `401` JSON `{"error":"unauthorized"}`.
- Non-public routes with valid env call `supabase.auth.getUser()` via `createMiddlewareClient(request, response)` (never `getSession()` alone) and verify `isAllowedEmail(user?.email, process.env.ALLOWED_EMAIL)`:
  - No user / auth error -> `"page"` returns `307` `/signin`; `"api"` returns `401` `{"error":"unauthorized"}`.
  - Valid user whose email is **not** allowlisted -> calls `await supabase.auth.signOut()`, then returns `307` `/signin` for `"page"` or `401` `{"error":"unauthorized"}` for `"api"`.
  - Allowlisted user -> passes through (`NextResponse.next`) without calling `signOut`, preserving session cookies and `X-Robots-Tag`.

---

## 6. `src/lib/supabase/server.ts` & `src/app/auth/callback/route.ts`

```ts
// src/lib/supabase/server.ts
export async function createClient(): Promise<SupabaseClient>;

// src/app/auth/callback/route.ts
import type { NextRequest, NextResponse } from "next/server";
export async function GET(request: NextRequest): Promise<NextResponse>;
```

- Uses `createClient()` from `@/lib/supabase/server`.
- Redirect targets are built strictly from `process.env.APP_ORIGIN` (or relative `"/signin"` if `APP_ORIGIN` is missing/invalid), **never** from `request.url` host, `Host`, `X-Forwarded-Host`, or `Origin` headers.
- Every response sets `X-Robots-Tag: noindex, nofollow, noarchive`.
- Only misconfig (`ALLOWED_EMAIL` or `APP_ORIGIN` missing/empty/invalid) and a missing/empty `code` with no error params redirect to bare `/signin` (`${APP_ORIGIN}/signin`, or relative `"/signin"` when `APP_ORIGIN` is invalid).
- After `exchangeCodeForSession(code)` succeeds, calls `supabase.auth.getUser()` and checks `isAllowedEmail(user?.email, process.env.ALLOWED_EMAIL)`:
  - Missing user / `getUser` failure -> clears session (`signOut()`, falling back to `signOut({ scope: "local" })`) and redirects (`307`) to `${APP_ORIGIN}/signin?error=failed`.
  - Non-allowlisted email -> clears session (`signOut()`, falling back to `signOut({ scope: "local" })`) and redirects (`307`) to `${APP_ORIGIN}/signin?error=not_allowed`.
  - Allowlisted user -> does **not** call `signOut()`, validates optional `next` query param with `safeNextPath(next)`, and redirects (`302`/`303`/`307`) to `${APP_ORIGIN}${safeNextPath(next)}`.
- Google sign-in & error mapping (`specs/google-sign-in.md` B; tested in `tests/auth-callback.test.ts`):
  - Query with `error` or `error_code` -> `307` `${APP_ORIGIN}/signin?error=not_allowed` when `error_code === "signup_disabled"`, else `307` `${APP_ORIGIN}/signin?error=failed`. `exchangeCodeForSession` is not called, raw values are never echoed, no session cookies set.
  - `exchangeCodeForSession` failure, `getUser` failure/null user, or thrown error -> `307` `${APP_ORIGIN}/signin?error=failed`.
  - Signed-in non-allowlisted user -> `signOut()` then `307` `${APP_ORIGIN}/signin?error=not_allowed`.
  - Missing `code` with no error params -> `307` `${APP_ORIGIN}/signin`; misconfig -> `307` `/signin`.

---

## 6b. Google Sign-In (`specs/google-sign-in.md`)

- **`src/lib/google-signin.ts`** (tested in `tests/google-signin.test.ts`):
  ```ts
  export function buildGoogleOAuthParams(origin: string): {
    provider: "google";
    options: {
      redirectTo: string;
      skipBrowserRedirect: true;
    };
  };

  export function isSupabaseAuthorizeUrl(
    url: string,
    supabaseUrl: string,
    appOrigin: string,
  ): boolean;
  ```
  - `buildGoogleOAuthParams(origin)` returns exact `{ provider: "google", options: { redirectTo: `${origin}/auth/callback`, skipBrowserRedirect: true } }` with no `queryParams`, `scopes`, `login_hint`, or `prompt`.
  - `isSupabaseAuthorizeUrl(url, supabaseUrl, appOrigin)` accepts only a valid URL whose protocol is `https:` (or `http:` only when `supabaseUrl` itself is `http:`), with no userinfo, origin equal to `new URL(supabaseUrl).origin`, pathname exactly `"/auth/v1/authorize"`, `provider === "google"`, and `redirect_to === `${origin}/auth/callback``.
- **`src/app/auth/google/route.ts`** (tested in `tests/auth-google-route.test.ts`):
  - Exports `dynamic = "force-dynamic"` and only `GET` (no `POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS`).
  - Missing/blank `ALLOWED_EMAIL` or invalid `APP_ORIGIN` -> `307` `appUrl("/signin?error=unavailable")` without calling Supabase.
  - Otherwise calls `createClient()` + `signInWithOAuth(buildGoogleOAuthParams(origin))`, validates `data.url` with `isSupabaseAuthorizeUrl`, and returns `307` `Location: data.url` (or `307` `appUrl("/signin?error=unavailable")` on invalid URL, returned error, or throw).
  - Every response carries `NO_STORE_HEADERS` and security headers (`X-Robots-Tag: noindex, nofollow, noarchive`, etc.); never reads `Host`, `X-Forwarded-Host`, `Origin`, or `Referer` for any URL.
- **`src/app/signin/page.tsx`** (tested in `tests/signin-page.test.ts`):
  - Server component accepting `{ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }`.
  - Renders masthead, byline `"Sign in to read today's edition."`, plain `<a href="/auth/google">` Google button with inline SVG G mark (never `next/link`), `"Or email me a link"` divider, existing magic-link `SignInForm`, and fixed error text from `signinErrorMessage(error)` only for `not_allowed` / `failed` / `unavailable`.
- **Long-lived session & silent refresh** (tested in `tests/supabase-cookies-real.test.ts`, `tests/middleware-auth-cookies.test.ts`, `tests/middleware.test.ts`, `tests/route-policy.test.ts`):
  - Real `@supabase/ssr` server client with `authCookieOptions()` writes auth cookies with `Max-Age=34560000` (400 days), `HttpOnly`, `SameSite=Lax`, `Secure` in production.
  - Middleware silently refreshes an expired access token using a valid refresh token, passes `/archive`, and writes refreshed cookies with `Max-Age=34560000` and `NO_STORE_HEADERS`.

---

## 6c. PKCE Verifier Cookie Cleanup (`specs/google-signin-cookie-cleanup.md`)

- **`src/app/auth/pkce-cookies.ts`** (tested in `tests/pkce-cookies.test.ts`, AT-C1):
  ```ts
  export const PKCE_VERIFIER_MAX_AGE_SECONDS = 600;
  export function isPkceVerifierCookieName(name: string): boolean;
  export function expireVerifierCookies(
    res: NextResponse,
    names: Iterable<string>,
  ): void;
  ```
  - `isPkceVerifierCookieName(name)` matches only `^sb-[a-z0-9]{1,64}-auth-token(-flow-[A-Za-z0-9_-]{8,64}|-flows)?-code-verifier(\.[0-9]{1,2})?$`; rejects session cookies (`sb-<ref>-auth-token`, `.0`, `.1`) and any malformed/oversized/uppercase-ref/short-flowId names.
  - `expireVerifierCookies(res, names)` directly sets `Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Lax` (plus `Secure` iff `authCookieOptions().secure`) with an empty value for each matching name, ignoring non-matching names and never calling Supabase.
- **Next finalizeResponse merge** (tested in `tests/pkce-cookies-next-finalize.test.ts`, Security HOLD 6047709402 finding 1): uses the installed Next internals (`MutableRequestCookiesAdapter.wrap` over `RequestCookies`, then `appendMutableCookies(new Headers(res.headers), store)` exactly as `finalizeResponse` does) instead of a mocked `cookies()` store. With `@supabase/ssr`-shaped cookie-store writes (`Max-Age=34560000`, or `""`/`Max-Age=0` removals):
  - `expireVerifierCookies` over a 400-day store write of each verifier form (fixed, `-flow-<id>-`, `-flows-`, `.0` chunk) leaves exactly one `Set-Cookie` per name with an empty value and `Expires` in 1970 or `Max-Age=0` (never an empty session cookie, never `Max-Age=34560000`).
  - A verifier re-set on the response with `verifierCookieAttributes(600)` keeps its value, `Max-Age=600` and an `Expires` about 600 s ahead after the merge.
  - `GET /auth/google` success: verifiers written by `signInWithOAuth` keep `Max-Age=600`; a verifier the client evicted stays expired. Unavailable exits after `signInWithOAuth` wrote verifiers (error result, untrusted URL, throw): every verifier stays expired.
  - `GET /auth/callback` success, `not_allowed`, `getUser` error and null user, after the exchange wrote the session through the store: every incoming-request verifier stays expired.
- **`GET /auth/google`** (tested in `tests/auth-google-route.test.ts`, AT-C2):
  - Success re-emits the three verifier cookies with `Max-Age=600` (no `34560000` verifier cookie) and writes no other cookies.
  - Every `/signin?error=unavailable` exit expires every written and incoming-request verifier cookie (`Max-Age=0`) without touching session cookies; `HEAD` still returns `405` with no `Set-Cookie`.
- **`GET /auth/callback`** (tested in `tests/auth-callback.test.ts` and `tests/auth-callback-location.test.ts`, AT-C3):
  - Every exit path (misconfig, OAuth error params, missing code, exchange error, null user, non-allowlisted, thrown error, and success including Location fallback) expires every incoming-request verifier cookie (`Max-Age=0`) and emits no verifier `Set-Cookie` when the request has none. Exits before a session exists, and success, never expire the session cookie or its chunks; a refusal after a successful exchange (null user, non-allowlisted, thrown error after the exchange) expires both (`Max-Age=0` and `Expires` at the epoch, SX1).

---

## 7. `src/app/api/editions/route.ts`

```ts
export async function GET(): Promise<Response>;
export async function POST(): Promise<Response>;
export async function PUT(): Promise<Response>;
export async function PATCH(): Promise<Response>;
export async function DELETE(): Promise<Response>;
export async function HEAD(): Promise<Response>;
export async function OPTIONS(): Promise<Response>;
```

- Every HTTP method returns HTTP `501` with JSON body `{"error":"not_implemented"}` and header `X-Robots-Tag: noindex, nofollow, noarchive`.

---

## 8. `next.config.ts`, `src/app/robots.ts`, `src/app/layout.tsx`

- **`next.config.ts`**: default export `NextConfig` with `async headers()` returning an entry with `source: "/:path*"` and headers:
  - `X-Robots-Tag`: `"noindex, nofollow, noarchive"`
  - `Referrer-Policy`: `"no-referrer"`
  - `X-Content-Type-Options`: `"nosniff"`
  - `X-Frame-Options`: `"DENY"`
  - (Fix round 1) `Content-Security-Policy`: `"frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"`
  - (Fix round 1) `Permissions-Policy`: `"camera=(), microphone=(), geolocation=()"`
  - (Fix round 1) `Strict-Transport-Security`: `"max-age=63072000; includeSubDomains"`
  - The same list (`SECURITY_HEADERS` in `src/lib/security-headers.ts`) is applied by middleware and the route-level helpers.
- **`src/app/robots.ts`**: `export default function robots(): MetadataRoute.Robots` returning `{ rules: { userAgent: "*", disallow: "/" } }` (no sitemap exposing routes).
- **`src/app/layout.tsx`**: `export const metadata: Metadata` with `robots: { index: false, follow: false }` and **no** `openGraph` or `twitter` keys (nor `og:*`/`twitter:*` entries in `metadata.other`).

---

## 9. `scripts/check-no-x-writes.sh` & `supabase/migrations/*.sql`

- **`scripts/check-no-x-writes.sh [dir...]`**:
  - Scans provided directories, or by default the repository excluding `node_modules`, `.next`, `.git`, `specs/`, and `scripts/__fixtures__/`.
  - Exits `1` (case-insensitive) if any scanned file contains forbidden X hosts (`api.x.com`, `api.twitter.com`, `upload.twitter.com`, `upload.x.com`), X write paths (`/2/tweets`, `/likes`, `/retweets`, `/following`, `/dm_conversations`, `/dm_events`, `/bookmarks` with write verbs, `/1.1/statuses/update`), or X write MCP/tool names (`create_posts`, `create_post`, `delete_post`, `like_post`, `unlike_post`, `repost`, `retweet`, `follow_user`, `unfollow_user`, `send_dm`, `create_dm`, `dm_send`, `xchat_send`).
  - Exits `0` when clean.
- **`supabase/migrations/*.sql`**:
  - (Fix round 1) `20261120010000_slice1_hardening.sql` replaces `public.is_matt()` with `private.is_matt()` (execute granted to `authenticated` only, plus `usage` on schema `private`), repoints every policy to it, and adds the NOT NULL / FK / `ratings.story_key` check / BEFORE UPDATE guard hardening recorded in the spec amendment.
  - Implements `private.allowlist`, `public.is_matt()` (`SECURITY DEFINER`, `SET search_path = ''`; moved to `private.is_matt()` in fix round 1), `public.editions`, `public.stories`, `public.ratings`, `public.finish_answers`, `ENABLE` + `FORCE ROW LEVEL SECURITY` on all four public tables, `REVOKE ALL` from `anon`/`authenticated` + minimal grants, RLS policies, and `BEFORE UPDATE OR DELETE` immutability triggers on `editions` and `stories` as tested by `supabase/tests/rls.test.sql`.
