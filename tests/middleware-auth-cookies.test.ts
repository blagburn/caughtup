import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_STORE_HEADERS } from "@/lib/supabase/cookie-options";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import { middleware } from "../middleware";

// S1: whatever response middleware returns (pass-through, 307, 401) carries the
// auth cookies AND the no-cache headers written to the cookie carrier.

vi.mock("@/lib/supabase/middleware-client", () => ({
  createMiddlewareClient: vi.fn(),
}));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "owner@example.com";
const COOKIE = "sb-ref-auth-token";
const COOKIE_FLAGS = { path: "/", httpOnly: true, sameSite: "lax", secure: true } as const;

function writeAuthState(res: NextResponse, value: string, maxAge: number) {
  res.cookies.set(COOKIE, value, { ...COOKIE_FLAGS, maxAge });
  for (const [key, headerValue] of Object.entries(NO_STORE_HEADERS)) {
    res.headers.set(key, headerValue);
  }
}

/** Fake client that behaves like @supabase/ssr: it refreshes on getUser() and clears on signOut(). */
function mockRefreshingClient(user: { id: string; email?: string } | null) {
  const signOut = vi.fn();
  vi.mocked(createMiddlewareClient).mockImplementation((_req, res) => {
    signOut.mockImplementation(async () => {
      writeAuthState(res, "", 0);
      return { error: null };
    });
    return {
      auth: {
        getUser: vi.fn(async () => {
          writeAuthState(res, "refreshed", 400);
          return { data: { user }, error: user ? null : new Error("no session") };
        }),
        signOut,
      },
    };
  });
  return { signOut };
}

function expectAuthStateCarried(res: Response, cookieValue: string) {
  const setCookie = res.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain(`${COOKIE}=${cookieValue}`);
  expect(setCookie).toMatch(/;\s*HttpOnly/i);
  expect(setCookie).toMatch(/;\s*Secure/i);
  expect(setCookie).toMatch(/;\s*SameSite=lax/i);
  expect(res.headers.get("cache-control")).toBe(NO_STORE_HEADERS["Cache-Control"]);
  expect(res.headers.get("expires")).toBe(NO_STORE_HEADERS.Expires);
  expect(res.headers.get("pragma")).toBe(NO_STORE_HEADERS.Pragma);
}

describe("middleware carries auth cookies and cache headers (S1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allowlisted pass-through", async () => {
    mockRefreshingClient({ id: "u1", email: ALLOWED_EMAIL });
    const res = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expectAuthStateCarried(res, "refreshed");
  });

  it("signed-out page 307 and api 401", async () => {
    mockRefreshingClient(null);

    const page = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));
    expect(page.status).toBe(307);
    expectAuthStateCarried(page, "refreshed");

    const api = await middleware(new NextRequest(`${APP_ORIGIN}/api/anything`));
    expect(api.status).toBe(401);
    expectAuthStateCarried(api, "refreshed");
  });

  it("non-allowlisted user: sign-out cookie and cache headers reach the 307", async () => {
    const { signOut } = mockRefreshingClient({ id: "u2", email: "other@example.com" });
    const res = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(307);
    expectAuthStateCarried(res, "");
    expect(res.headers.get("set-cookie") ?? "").toMatch(/Max-Age=0/i);
  });

  it("refreshes an expired access token with a valid refresh token, passes /archive, and writes new cookies with Max-Age=34560000 (AT-G5)", async () => {
    const PROJECT_REF = "abcdefghijklmnopqrst";
    const STORAGE_KEY = `sb-${PROJECT_REF}-auth-token`;

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `https://${PROJECT_REF}.supabase.co`);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");

    const nowSec = Math.floor(Date.now() / 1000);
    const makeJwt = (exp: number) => {
      const header = Buffer.from(
        JSON.stringify({ alg: "HS256", typ: "JWT" }),
      ).toString("base64url");
      const payload = Buffer.from(
        JSON.stringify({
          sub: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          exp,
        }),
      ).toString("base64url");
      return `${header}.${payload}.sig`;
    };

    const expiredAccessToken = makeJwt(nowSec - 3600);
    const freshAccessToken = makeJwt(nowSec + 3600);

    const expiredSessionCookie = `base64-${Buffer.from(
      JSON.stringify({
        access_token: expiredAccessToken,
        refresh_token: "valid-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: nowSec - 3600,
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          aud: "authenticated",
          email: ALLOWED_EMAIL,
        },
      }),
    ).toString("base64url")}`;

    let refreshed = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/auth/v1/token") && url.includes("grant_type=refresh_token")) {
        refreshed = true;
        return new Response(
          JSON.stringify({
            access_token: freshAccessToken,
            refresh_token: "rotated-refresh-token",
            token_type: "bearer",
            expires_in: 3600,
            expires_at: nowSec + 3600,
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              aud: "authenticated",
              email: ALLOWED_EMAIL,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/auth/v1/user")) {
        return new Response(
          JSON.stringify({
            id: "11111111-1111-4111-8111-111111111111",
            aud: "authenticated",
            email: ALLOWED_EMAIL,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const actual = await vi.importActual<{
        createMiddlewareClient: typeof createMiddlewareClient;
      }>("@/lib/supabase/middleware-client");
      vi.mocked(createMiddlewareClient).mockImplementationOnce((req, res) =>
        actual.createMiddlewareClient(req, res),
      );

      const req = new NextRequest(`${APP_ORIGIN}/archive`, {
        headers: { cookie: `${STORAGE_KEY}=${expiredSessionCookie}` },
      });
      const res = await middleware(req);

      expect(refreshed).toBe(true);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");

      const setCookie = res.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain(`${STORAGE_KEY}=`);
      expect(setCookie).toMatch(/Max-Age=34560000/i);
      expect(setCookie).toMatch(/;\s*HttpOnly/i);
      expect(setCookie).toMatch(/;\s*Secure/i);
      expect(setCookie).toMatch(/;\s*SameSite=lax/i);
      expect(setCookie).toMatch(/;\s*Path=\//i);
      expect(res.headers.get("cache-control")).toBe(
        NO_STORE_HEADERS["Cache-Control"],
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
