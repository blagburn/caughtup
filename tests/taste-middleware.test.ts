import "next/dist/server/node-environment-baseline";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_CSP } from "@/lib/csp";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import { middleware } from "../middleware";

vi.mock("@/lib/supabase/middleware-client", () => ({
  createMiddlewareClient: vi.fn(),
}));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "owner@example.com";

function setupMockAuth(user: { id: string; email?: string } | null) {
  const getUser = vi.fn(async () => ({
    data: { user },
    error: user ? null : new Error("Auth session missing"),
  }));
  const signOut = vi.fn(async () => ({ error: null }));
  const getSession = vi.fn(async () => ({
    data: {
      session: {
        user: { id: "forged-cookie-user", email: ALLOWED_EMAIL },
      },
    },
    error: null,
  }));

  vi.mocked(createMiddlewareClient).mockReturnValue({
    auth: {
      getUser,
      signOut,
      getSession,
    },
  });

  return { getUser, signOut, getSession };
}

function expectApiMiddlewareHeaders(res: Response) {
  const robotsTag = res.headers.get("x-robots-tag") ?? "";
  expect(robotsTag).toContain("noindex");
  expect(robotsTag).toContain("nofollow");
  expect(robotsTag).toContain("noarchive");
  expect(res.headers.get("content-security-policy")).toBe(API_CSP);
}

describe("middleware for taste-taps routes (specs/taste-taps.md M1-M3)", () => {
  const originalAllowedEmail = process.env.ALLOWED_EMAIL;
  const originalAppOrigin = process.env.APP_ORIGIN;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
    process.env.APP_ORIGIN = APP_ORIGIN;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
  });

  afterEach(() => {
    if (originalAllowedEmail === undefined) {
      delete process.env.ALLOWED_EMAIL;
    } else {
      process.env.ALLOWED_EMAIL = originalAllowedEmail;
    }
    if (originalAppOrigin === undefined) {
      delete process.env.APP_ORIGIN;
    } else {
      process.env.APP_ORIGIN = originalAppOrigin;
    }
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
    if (originalSupabaseKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    }
  });

  it("M1: signed-out POST /api/votes gets 401 JSON from middleware, while GET /api/taste passes through as public", async () => {
    setupMockAuth(null);

    const voteReq = new NextRequest(`${APP_ORIGIN}/api/votes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "s1",
        vote: "more",
      }),
    });
    const voteRes = await middleware(voteReq);
    expect(voteRes.status).toBe(401);
    await expect(voteRes.json()).resolves.toEqual({ error: "unauthorized" });
    expectApiMiddlewareHeaders(voteRes);

    vi.mocked(createMiddlewareClient).mockClear();

    for (const tastePath of ["/api/taste", "/api/taste/", "/api/taste?days=7"]) {
      const tasteReq = new NextRequest(`${APP_ORIGIN}${tastePath}`, {
        method: "GET",
      });
      const tasteRes = await middleware(tasteReq);
      expect(tasteRes.status, tastePath).toBe(200);
      expect(tasteRes.headers.get("x-middleware-next"), tastePath).toBe("1");
      expectApiMiddlewareHeaders(tasteRes);
    }
    expect(createMiddlewareClient).not.toHaveBeenCalled();
  });

  it("M2: /api/taste look-alikes and traversal variants are not public and are denied when signed out", async () => {
    setupMockAuth(null);

    for (const path of [
      "/api/taste-admin",
      "/api/taste/x",
      "/api/taste/../votes",
      "/api/votes/extra",
    ]) {
      const req = new NextRequest(`${APP_ORIGIN}${path}`);
      const res = await middleware(req);
      expect(res.status, path).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
      expectApiMiddlewareHeaders(res);
    }

    // Uppercase variants are never public (route-policy classifies /API/* as page -> 307 /signin, or api -> 401)
    for (const path of ["/API/TASTE", "/API/VOTES"]) {
      const req = new NextRequest(`${APP_ORIGIN}${path}`);
      const res = await middleware(req);
      expect([307, 401], path).toContain(res.status);
      expect(res.headers.get("x-middleware-next"), path).toBeNull();
      const robotsTag = res.headers.get("x-robots-tag") ?? "";
      expect(robotsTag, path).toContain("noindex");
    }
  });

  it("M3: non-allowlisted session on /api/votes is signed out and answered 401; allowlisted Matt passes through", async () => {
    for (const email of ["other@example.com", "owner+tag@example.com"]) {
      const { signOut } = setupMockAuth({
        id: "22222222-2222-4222-8222-222222222222",
        email,
      });

      const res = await middleware(
        new NextRequest(`${APP_ORIGIN}/api/votes`, { method: "POST" }),
      );
      expect(signOut, email).toHaveBeenCalledTimes(1);
      expect(res.status, email).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
      expectApiMiddlewareHeaders(res);
    }

    const matt = setupMockAuth({
      id: "11111111-1111-4111-8111-111111111111",
      email: "  Owner@Example.com ",
    });
    const okRes = await middleware(
      new NextRequest(`${APP_ORIGIN}/api/votes`, { method: "POST" }),
    );
    expect(matt.signOut).not.toHaveBeenCalled();
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("x-middleware-next")).toBe("1");
    expectApiMiddlewareHeaders(okRes);
  });
});
