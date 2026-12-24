import { NextRequest, NextResponse } from "next/server";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import {
  appendMutableCookies,
  MutableRequestCookiesAdapter,
} from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callbackGET } from "@/app/auth/callback/route";
import { GET as googleGET } from "@/app/auth/google/route";
import {
  expireVerifierCookies,
  PKCE_VERIFIER_MAX_AGE_SECONDS,
  verifierCookieAttributes,
} from "@/app/auth/pkce-cookies";

/*
 * Security HOLD (review 6047709402) finding 1.
 *
 * In a deployed route handler, Next's finalizeResponse calls
 * appendMutableCookies(new Headers(res.headers), requestStore.mutableCookies)
 * whenever the handler wrote through cookies(). That re-parses every
 * Set-Cookie on the returned response, and the parser drops falsy attributes,
 * so a bare Max-Age=0 is lost and an expired verifier comes out as an
 * empty-valued session cookie. The other suites mock cookies() and never run
 * this step; this one uses the installed Next internals instead.
 *
 * finalize() below is the exact merge finalizeResponse performs.
 */

type ResponseCookieStore = ReturnType<typeof MutableRequestCookiesAdapter.wrap>;

const { holder, fakeSupabase } = vi.hoisted(() => {
  const state: { store: unknown } = { store: null };
  const supabase = {
    auth: {
      signInWithOAuth: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      getUser: vi.fn(),
      signOut: vi.fn(),
    },
  };
  return { holder: state, fakeSupabase: supabase };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => holder.store),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => fakeSupabase),
}));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "allowed@example.com";
const SUPABASE_URL = "https://example.supabase.co";
const FLOW_ID = "AbCd1234_xy-90";
const VALID_AUTHORIZE_URL =
  `${SUPABASE_URL}/auth/v1/authorize?provider=google` +
  `&redirect_to=${encodeURIComponent(`${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`)}` +
  "&code_challenge=pkce-challenge-123&code_challenge_method=s256";

const STORAGE_KEY = "sb-example-auth-token";
const FIXED_VERIFIER = `${STORAGE_KEY}-code-verifier`;
const FLOW_VERIFIER = `${STORAGE_KEY}-flow-${FLOW_ID}-code-verifier`;
const FLOWS_VERIFIER = `${STORAGE_KEY}-flows-code-verifier`;
const VERIFIERS = [FIXED_VERIFIER, FLOW_VERIFIER, FLOWS_VERIFIER] as const;

// What @supabase/ssr writes through the cookie store: its forced 400 days.
const SSR_WRITE = {
  path: "/",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: true,
  maxAge: 34560000,
};
// What @supabase/ssr writes through the cookie store to remove a cookie.
const SSR_REMOVE = { ...SSR_WRITE, maxAge: 0 };
const PLACEHOLDER = "verifier-placeholder";

/** The request store Next builds for a route handler (request-store.js). */
function newRequestStore(cookieHeader?: string): ResponseCookieStore {
  const headers = new Headers(cookieHeader ? { cookie: cookieHeader } : {});
  return MutableRequestCookiesAdapter.wrap(new RequestCookies(headers));
}

function useStore(cookieHeader?: string): ResponseCookieStore {
  const store = newRequestStore(cookieHeader);
  holder.store = store;
  return store;
}

/** finalizeResponse's merge of the cookie store into the returned response. */
function finalize(res: Response, store: ResponseCookieStore): Headers {
  const headers = new Headers(res.headers);
  // True means Next re-parsed and rewrote the response's Set-Cookie headers.
  expect(appendMutableCookies(headers, store)).toBe(true);
  return headers;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function finalSetCookie(headers: Headers, name: string): string {
  const matches = headers
    .getSetCookie()
    .filter((h) => h.startsWith(`${name}=`));
  expect(matches, name).toHaveLength(1);
  return matches[0]!;
}

function expiresOf(header: string): Date | null {
  const match = /;\s*Expires=([^;]+)/i.exec(header);
  return match ? new Date(match[1]!) : null;
}

function expectAuthAttributes(header: string, name: string) {
  expect(header, name).toMatch(/;\s*Path=\/(?:;|$)/i);
  expect(header, name).toMatch(/;\s*HttpOnly(?:;|$)/i);
  expect(header, name).toMatch(/;\s*SameSite=lax(?:;|$)/i);
  expect(header, name).toMatch(/;\s*Secure(?:;|$)/i);
}

/** Empty value AND an expiry in 1970 or Max-Age=0: never a session cookie. */
function expectExpiredAfterFinalize(headers: Headers, name: string) {
  const header = finalSetCookie(headers, name);
  expect(header, name).toMatch(new RegExp(`^${escapeRegExp(name)}=;`));
  expect(header, name).not.toMatch(/Max-Age=34560000/i);
  const expires = expiresOf(header);
  const epochExpiry = expires !== null && expires.getUTCFullYear() === 1970;
  const zeroMaxAge = /;\s*Max-Age=0(?:;|$)/i.test(header);
  expect(
    epochExpiry || zeroMaxAge,
    `${name}: Set-Cookie has neither Expires in 1970 nor Max-Age=0 (session cookie): ${header}`,
  ).toBe(true);
  expectAuthAttributes(header, name);
}

/** Non-empty value, Max-Age=600 and Expires about 600 s from now. */
function expectShortLivedAfterFinalize(
  headers: Headers,
  name: string,
  before: number,
) {
  const header = finalSetCookie(headers, name);
  expect(header, name).toMatch(
    new RegExp(`^${escapeRegExp(name)}=${PLACEHOLDER};`),
  );
  expect(header, name).toMatch(
    new RegExp(`;\\s*Max-Age=${PKCE_VERIFIER_MAX_AGE_SECONDS}(?:;|$)`, "i"),
  );
  expect(header, name).not.toMatch(/Max-Age=34560000/i);
  const expires = expiresOf(header);
  expect(expires, `${name}: Expires`).not.toBeNull();
  const ms = PKCE_VERIFIER_MAX_AGE_SECONDS * 1000;
  // Expires has 1 s resolution, so allow a second of rounding either side.
  expect(expires!.getTime(), name).toBeGreaterThanOrEqual(before + ms - 1000);
  expect(expires!.getTime(), name).toBeLessThanOrEqual(Date.now() + ms + 1000);
  expectAuthAttributes(header, name);
}

describe("PKCE verifier cookies after Next finalizeResponse / appendMutableCookies (Security HOLD 6047709402 #1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("ALLOWED_X_USER_ID", "");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
    holder.store = null;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    holder.store = null;
  });

  it("expireVerifierCookies on the response beats a 400-day cookie-store write of each verifier form", () => {
    const store = newRequestStore();
    const names = [...VERIFIERS, `${FLOW_VERIFIER}.0`];
    for (const name of names) store.set(name, PLACEHOLDER, SSR_WRITE);

    const res = NextResponse.redirect(`${APP_ORIGIN}/signin?error=unavailable`);
    expireVerifierCookies(res, names);
    const headers = finalize(res, store);

    for (const name of names) expectExpiredAfterFinalize(headers, name);
  });

  it("a verifier re-set at Max-Age=600 on the response keeps Max-Age=600 over a 400-day cookie-store write", () => {
    const store = newRequestStore();
    for (const name of VERIFIERS) store.set(name, PLACEHOLDER, SSR_WRITE);

    const before = Date.now();
    const res = NextResponse.redirect(VALID_AUTHORIZE_URL);
    const shortLived = verifierCookieAttributes(PKCE_VERIFIER_MAX_AGE_SECONDS);
    for (const name of VERIFIERS) res.cookies.set(name, PLACEHOLDER, shortLived);
    const headers = finalize(res, store);

    for (const name of VERIFIERS) {
      expectShortLivedAfterFinalize(headers, name, before);
    }
  });

  it("/auth/google success: written verifiers keep Max-Age=600 and an evicted verifier stays expired", async () => {
    const store = useStore(`${FLOWS_VERIFIER}=stale-placeholder`);
    fakeSupabase.auth.signInWithOAuth.mockImplementation(async () => {
      store.set(FIXED_VERIFIER, PLACEHOLDER, SSR_WRITE);
      store.set(FLOW_VERIFIER, PLACEHOLDER, SSR_WRITE);
      store.set(FLOWS_VERIFIER, "", SSR_REMOVE);
      return {
        data: { provider: "google", url: VALID_AUTHORIZE_URL },
        error: null,
      };
    });

    const before = Date.now();
    const res = await googleGET(new NextRequest(`${APP_ORIGIN}/auth/google`, {
      headers: { cookie: `${FLOWS_VERIFIER}=stale-placeholder` },
    }));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(VALID_AUTHORIZE_URL);
    const headers = finalize(res, store);

    expectShortLivedAfterFinalize(headers, FIXED_VERIFIER, before);
    expectShortLivedAfterFinalize(headers, FLOW_VERIFIER, before);
    expectExpiredAfterFinalize(headers, FLOWS_VERIFIER);
  });

  it.each([
    [
      "signInWithOAuth error",
      async () => ({ data: { provider: "google", url: null }, error: new Error("x") }),
    ],
    [
      "untrusted authorize URL",
      async () => ({
        data: { provider: "google", url: "https://evil.example/authorize" },
        error: null,
      }),
    ],
    [
      "signInWithOAuth throws",
      async () => {
        throw new Error("network");
      },
    ],
  ])(
    "/auth/google unavailable after signInWithOAuth wrote verifiers (%s): every verifier stays expired",
    async (_label, outcome) => {
      const store = useStore(`${FIXED_VERIFIER}=stale-placeholder`);
      fakeSupabase.auth.signInWithOAuth.mockImplementation(async () => {
        for (const name of VERIFIERS) store.set(name, PLACEHOLDER, SSR_WRITE);
        return outcome();
      });

      const res = await googleGET(
        new NextRequest(`${APP_ORIGIN}/auth/google`, {
          headers: { cookie: `${FIXED_VERIFIER}=stale-placeholder` },
        }),
      );
      expect(res.headers.get("location")).toBe(
        `${APP_ORIGIN}/signin?error=unavailable`,
      );
      const headers = finalize(res, store);

      for (const name of VERIFIERS) expectExpiredAfterFinalize(headers, name);
    },
  );

  it.each([
    [
      "success",
      {
        data: {
          user: {
            id: "u1",
            email: ALLOWED_EMAIL,
            identities: [
              {
                provider: "google",
                identity_data: { email: ALLOWED_EMAIL, email_verified: true },
              },
            ],
          },
        },
        error: null,
      },
      `${APP_ORIGIN}/archive`,
    ],
    [
      "not_allowed",
      { data: { user: { id: "u2", email: "other@example.com" } }, error: null },
      `${APP_ORIGIN}/signin?error=not_allowed`,
    ],
    [
      "getUser error",
      { data: { user: null }, error: new Error("getUser failed") },
      `${APP_ORIGIN}/signin?error=failed`,
    ],
    [
      "getUser null user",
      { data: { user: null }, error: null },
      `${APP_ORIGIN}/signin?error=failed`,
    ],
  ])(
    "/auth/callback %s after the exchange wrote the session: every request verifier stays expired",
    async (_label, getUserResult, location) => {
      const cookieHeader = VERIFIERS.map((n) => `${n}=stale-placeholder`).join(
        "; ",
      );
      const store = useStore(cookieHeader);
      fakeSupabase.auth.exchangeCodeForSession.mockImplementation(async () => {
        store.set(STORAGE_KEY, "session-placeholder", SSR_WRITE);
        store.set(FIXED_VERIFIER, "", SSR_REMOVE);
        return { data: {}, error: null };
      });
      fakeSupabase.auth.getUser.mockResolvedValue(getUserResult);
      fakeSupabase.auth.signOut.mockImplementation(async () => {
        store.set(STORAGE_KEY, "", SSR_REMOVE);
        return { error: null };
      });

      const res = await callbackGET(
        new NextRequest(`${APP_ORIGIN}/auth/callback?code=abc`, {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(location);
      const headers = finalize(res, store);

      for (const name of VERIFIERS) expectExpiredAfterFinalize(headers, name);
    },
  );
});
