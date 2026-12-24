import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET as editionsGET } from "@/app/api/editions/route";
import { API_CSP } from "@/lib/csp";
import { redirectTo, unauthorizedJson } from "@/lib/http";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import nextConfig from "../next.config";
import { middleware } from "../middleware";

// S5 + Slice 2 Spec E: base security headers ride along on every response;
// HTML/page responses get a single nonce CSP, /api/* gets API_CSP, and
// next.config only puts static CSP on middleware-excluded static routes so HTML
// never carries duplicate Content-Security-Policy headers.

vi.mock("@/lib/supabase/middleware-client", () => ({
  createMiddlewareClient: vi.fn(),
}));

const APP_ORIGIN = "https://your-app.example.com";

const BASE_EXPECTED: Readonly<Record<string, string>> = {
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

function expectBaseHeaders(res: Response) {
  for (const [key, value] of Object.entries(BASE_EXPECTED)) {
    expect(res.headers.get(key), key).toBe(value);
  }
}

function expectPageNonceCsp(res: Response) {
  expectBaseHeaders(res);
  const csp = res.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("form-action 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).not.toContain(",");
}

function expectApiCsp(res: Response) {
  expectBaseHeaders(res);
  expect(res.headers.get("content-security-policy")).toBe(API_CSP);
}

function mockUser(user: { id: string; email: string } | null) {
  vi.mocked(createMiddlewareClient).mockReturnValue({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user },
        error: user ? null : new Error("no session"),
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  });
}

describe("security headers & Slice 2 CSP split (S5, spec E, AT-19, AT-20)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", "owner@example.com");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NODE_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("next.config applies all base non-CSP headers to /:path* without duplicating CSP on HTML", async () => {
    const rules = await nextConfig.headers!();
    const catchAll = rules.find((rule) => rule.source === "/:path*");
    expect(catchAll).toBeDefined();
    const byKey = new Map(
      catchAll!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );
    for (const [key, value] of Object.entries(BASE_EXPECTED)) {
      expect(byKey.get(key), key).toBe(value);
    }
    expect(byKey.has("content-security-policy")).toBe(false);
  });

  it("middleware sets nonce page CSP on pages/307 and API_CSP on /api/*", async () => {
    mockUser(null);
    expectPageNonceCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/signin`)),
    );
    expectPageNonceCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/archive`)),
    );
    expectApiCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/api/anything`)),
    );
    expectApiCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/api/editions`)),
    );

    mockUser({ id: "u1", email: "owner@example.com" });
    expectPageNonceCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/archive`)),
    );
  });

  it("fail-closed middleware responses (env missing) carry base headers and appropriate CSP", async () => {
    vi.stubEnv("APP_ORIGIN", "");
    expectPageNonceCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/archive`)),
    );
    expectApiCsp(
      await middleware(new NextRequest(`${APP_ORIGIN}/api/anything`)),
    );
  });

  it("route-level helpers (redirectTo, unauthorizedJson, /api/editions 405) carry security headers", async () => {
    const redir = redirectTo(`${APP_ORIGIN}/signin`);
    expectBaseHeaders(redir);
    expect(redir.headers.get("content-security-policy") ?? "").toContain(
      "frame-ancestors 'none'",
    );

    expectApiCsp(unauthorizedJson());
    expectApiCsp(
      await editionsGET(new NextRequest(`${APP_ORIGIN}/api/editions`)),
    );
  });
});
