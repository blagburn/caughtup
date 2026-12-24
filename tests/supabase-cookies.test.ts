import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// S1: both Supabase clients set httpOnly / SameSite=Lax / Secure auth cookies
// from one shared helper, and the middleware client forwards the no-cache
// headers @supabase/ssr hands to setAll().

const { createServerClientMock, cookieStore } = vi.hoisted(() => ({
  createServerClientMock: vi.fn((...args: unknown[]) => ({ auth: {}, args })),
  cookieStore: {
    getAll: vi.fn(() => [] as { name: string; value: string }[]),
    set: vi.fn(),
  },
}));

vi.mock("@supabase/ssr", () => ({ createServerClient: createServerClientMock }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => cookieStore) }));

import { authCookieOptions } from "@/lib/supabase/cookie-options";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import { createClient } from "@/lib/supabase/server";

const APP_ORIGIN = "https://your-app.example.com";
const SUPABASE_CACHE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
};

interface CapturedOptions {
  cookieOptions?: Record<string, unknown>;
  cookies: {
    getAll: () => unknown;
    setAll?: (
      cookies: { name: string; value: string; options: Record<string, unknown> }[],
      headers: Record<string, string>,
    ) => void;
  };
}

function lastOptions(): CapturedOptions {
  const calls = createServerClientMock.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1]![2] as CapturedOptions;
}

function middlewareClientOptions(): CapturedOptions {
  createMiddlewareClient(new NextRequest(`${APP_ORIGIN}/archive`), NextResponse.next());
  return lastOptions();
}

async function serverClientOptions(): Promise<CapturedOptions> {
  await createClient();
  return lastOptions();
}

describe("authCookieOptions (S1)", () => {
  it("always sets path=/, httpOnly, SameSite=lax", () => {
    for (const [origin, env] of [
      [APP_ORIGIN, "production"],
      ["http://127.0.0.1:3000", "development"],
      [undefined, "test"],
    ] as const) {
      expect(authCookieOptions(origin, env)).toMatchObject({
        path: "/",
        httpOnly: true,
        sameSite: "lax",
      });
    }
  });

  it("is always Secure in production, and in non-production exactly when APP_ORIGIN is https (spec G, AT-22)", () => {
    expect(authCookieOptions(APP_ORIGIN, "development").secure).toBe(true);
    expect(authCookieOptions(`${APP_ORIGIN}/`, "test").secure).toBe(true);
    expect(authCookieOptions("http://127.0.0.1:3000", "production").secure).toBe(true);
    expect(authCookieOptions("http://127.0.0.1:3000", "development").secure).toBe(false);
    expect(authCookieOptions("http://127.0.0.1:3000", "test").secure).toBe(false);
  });

  it("falls back to NODE_ENV === production when APP_ORIGIN is unset or invalid (AT-22)", () => {
    vi.stubEnv("APP_ORIGIN", "");
    for (const origin of [undefined, "", "   ", "javascript:alert(1)", "not a url"]) {
      expect(authCookieOptions(origin, "production").secure).toBe(true);
      expect(authCookieOptions(origin, "development").secure).toBe(false);
      expect(authCookieOptions(origin, undefined).secure).toBe(false);
    }
  });
});

describe("Supabase clients share the auth cookie options (S1 & AT-22)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "dummy-publishable");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const expected = { path: "/", httpOnly: true, sameSite: "lax", secure: true };

  it("server client (createClient) passes httpOnly/lax/secure cookieOptions", async () => {
    expect((await serverClientOptions()).cookieOptions).toEqual(expected);
  });

  it("middleware client (createMiddlewareClient) passes httpOnly/lax/secure cookieOptions", () => {
    expect(middlewareClientOptions().cookieOptions).toEqual(expected);
  });

  it("both clients drop Secure for an http APP_ORIGIN only outside production, and keep Secure in production even for http or unset APP_ORIGIN (AT-22)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_ORIGIN", "http://127.0.0.1:3000");
    expect((await serverClientOptions()).cookieOptions).toEqual({ ...expected, secure: false });
    expect(middlewareClientOptions().cookieOptions).toEqual({ ...expected, secure: false });

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "http://127.0.0.1:3000");
    expect((await serverClientOptions()).cookieOptions).toEqual(expected);
    expect(middlewareClientOptions().cookieOptions).toEqual(expected);

    vi.stubEnv("APP_ORIGIN", "");
    expect((await serverClientOptions()).cookieOptions).toEqual(expected);
    expect(middlewareClientOptions().cookieOptions).toEqual(expected);
  });

  it("middleware setAll writes cookies (with their options) to the response and request, and forwards the cache headers", () => {
    const req = new NextRequest(`${APP_ORIGIN}/archive`);
    const res = NextResponse.next();
    createMiddlewareClient(req, res);

    lastOptions().cookies.setAll!(
      [
        {
          name: "sb-ref-auth-token",
          value: "refreshed",
          options: { ...authCookieOptions(), maxAge: 400 },
        },
      ],
      SUPABASE_CACHE_HEADERS,
    );

    expect(res.headers.get("cache-control")).toBe(SUPABASE_CACHE_HEADERS["Cache-Control"]);
    expect(res.headers.get("expires")).toBe("0");
    expect(res.headers.get("pragma")).toBe("no-cache");

    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("sb-ref-auth-token=refreshed");
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*Secure/i);
    expect(setCookie).toMatch(/;\s*SameSite=lax/i);
    expect(setCookie).toMatch(/;\s*Path=\//i);

    expect(req.cookies.get("sb-ref-auth-token")?.value).toBe("refreshed");
  });

  it("middleware setAll tolerates the empty headers object sent on later writes", () => {
    const res = NextResponse.next();
    createMiddlewareClient(new NextRequest(`${APP_ORIGIN}/archive`), res);

    lastOptions().cookies.setAll!(
      [{ name: "sb-ref-auth-token", value: "v2", options: authCookieOptions() }],
      {},
    );

    expect(res.headers.get("set-cookie") ?? "").toContain("sb-ref-auth-token=v2");
    expect(res.headers.get("cache-control")).toBeNull();
  });

  it("server setAll writes each cookie with its options to the Next cookie store", async () => {
    const options = { ...authCookieOptions(), maxAge: 400 };
    (await serverClientOptions()).cookies.setAll!(
      [{ name: "sb-ref-auth-token", value: "v", options }],
      SUPABASE_CACHE_HEADERS,
    );
    expect(cookieStore.set).toHaveBeenCalledWith("sb-ref-auth-token", "v", options);
  });
});
