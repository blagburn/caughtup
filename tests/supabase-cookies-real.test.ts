import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authCookieOptions } from "@/lib/supabase/cookie-options";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";

// S1, end to end through the real @supabase/ssr (no library mocks): when the
// library itself writes an auth cookie, the shared flags are on it and the
// cache headers it passes to setAll() land on the middleware response.
// Network is stubbed; nothing leaves the process.

const PROJECT_REF = "abcdefghijklmnopqrst";
const STORAGE_KEY = `sb-${PROJECT_REF}-auth-token`;
const APP_ORIGIN = "https://your-app.example.com";

function sessionCookieValue(): string {
  const session = {
    access_token: "header.payload.signature",
    refresh_token: "refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "11111111-1111-4111-8111-111111111111", aud: "authenticated" },
  };
  return `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
}

describe("real @supabase/ssr cookie writes via createMiddlewareClient (S1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sign-out clears the session cookie with httpOnly/Secure/SameSite=lax/Path=/ and no-cache headers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `https://${PROJECT_REF}.supabase.co`);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const req = new NextRequest(`${APP_ORIGIN}/archive`, {
      headers: { cookie: `${STORAGE_KEY}=${sessionCookieValue()}` },
    });
    const res = NextResponse.next();

    const supabase = createMiddlewareClient(req, res);
    await supabase.auth.signOut();

    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${STORAGE_KEY}=`);
    expect(setCookie).toMatch(/Max-Age=0/i);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*Secure/i);
    expect(setCookie).toMatch(/;\s*SameSite=lax/i);
    expect(setCookie).toMatch(/;\s*Path=\//i);

    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(res.headers.get("cache-control") ?? "").toContain("private");
    expect(res.headers.get("expires")).toBe("0");
    expect(res.headers.get("pragma")).toBe("no-cache");
  });

  it("writes auth cookies through real @supabase/ssr server client with authCookieOptions() at Max-Age=34560000, HttpOnly, SameSite=Lax, Secure in production (AT-G5)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `https://${PROJECT_REF}.supabase.co`);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

    const nowSec = Math.floor(Date.now() / 1000);
    const jwtHeader = Buffer.from(
      JSON.stringify({ alg: "HS256", typ: "JWT" }),
    ).toString("base64url");
    const jwtPayload = Buffer.from(
      JSON.stringify({
        sub: "11111111-1111-4111-8111-111111111111",
        email: "owner@example.com",
        exp: nowSec + 3600,
      }),
    ).toString("base64url");
    const accessToken = `${jwtHeader}.${jwtPayload}.${Buffer.from("sig").toString("base64url")}`;

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "11111111-1111-4111-8111-111111111111",
          aud: "authenticated",
          email: "owner@example.com",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const written: Array<{
      name: string;
      value: string;
      options: Record<string, unknown>;
    }> = [];
    const serverClient = createServerClient(
      `https://${PROJECT_REF}.supabase.co`,
      "sb_publishable_dummy",
      {
        cookieOptions: authCookieOptions(),
        cookies: {
          getAll: () => [],
          setAll: (cookiesToSet) => {
            for (const cookie of cookiesToSet) {
              written.push({
                name: cookie.name,
                value: cookie.value,
                options: cookie.options as Record<string, unknown>,
              });
            }
          },
        },
      },
    );

    const { error } = await serverClient.auth.setSession({
      access_token: accessToken,
      refresh_token: "valid-refresh-token",
    });
    expect(error).toBeNull();

    const sessionCookie = written.find((c) => c.name === STORAGE_KEY);
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.options).toMatchObject({
      maxAge: 34560000,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });

    // Also verify serialized Set-Cookie header via NextResponse
    const res = NextResponse.next();
    for (const c of written) {
      res.cookies.set(c.name, c.value, c.options);
    }
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${STORAGE_KEY}=`);
    expect(setCookie).toMatch(/Max-Age=34560000/i);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*SameSite=lax/i);
    expect(setCookie).toMatch(/;\s*Secure/i);
  });
});
