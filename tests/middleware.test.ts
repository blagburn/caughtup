import "next/dist/server/node-environment-baseline";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import { config, middleware } from "../middleware";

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

function expectNoIndexHeader(res: Response) {
  const robotsTag = res.headers.get("x-robots-tag") ?? "";
  expect(robotsTag).toContain("noindex");
  expect(robotsTag).toContain("nofollow");
  expect(robotsTag).toContain("noarchive");
}

function expectAbsoluteSigninRedirect(res: Response) {
  expect(res.status).toBe(307);
  const location = res.headers.get("location");
  expect(location).toBeTruthy();
  const parsed = new URL(location!);
  expect(parsed.pathname).toMatch(/\/signin\/?$/);
  expectNoIndexHeader(res);
}

function matchesMiddlewareConfig(pathname: string): boolean {
  const rawMatchers: ReadonlyArray<string | { source: string }> = Array.isArray(
    config?.matcher,
  )
    ? config.matcher
    : config?.matcher
      ? [config.matcher]
      : [];

  return rawMatchers.some((entry: string | { source: string }) => {
    const source = typeof entry === "string" ? entry : entry.source;
    const regex = new RegExp(`^${source}$`);
    return regex.test(pathname);
  });
}

describe("middleware (spec AT-1, AT-3, AT-5)", () => {
  const originalAllowedEmail = process.env.ALLOWED_EMAIL;
  const originalAllowedXUserId = process.env.ALLOWED_X_USER_ID;
  const originalAppOrigin = process.env.APP_ORIGIN;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
    delete process.env.ALLOWED_X_USER_ID;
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
    if (originalAllowedXUserId === undefined) {
      delete process.env.ALLOWED_X_USER_ID;
    } else {
      process.env.ALLOWED_X_USER_ID = originalAllowedXUserId;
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

  it("redirects every signed-out page path in AT-1 verbatim with 307 Location /signin and X-Robots-Tag", async () => {
    setupMockAuth(null);

    const pagePaths: readonly string[] = [
      "/",
      "/archive",
      "/e/2026-11-20/morning",
      "/e/x/y",
      "/admin",
      "/signinX",
      "/_next/../archive",
      "/archive?x=1",
    ];

    for (const path of pagePaths) {
      const req = new NextRequest(`${APP_ORIGIN}${path}`);
      const res = await middleware(req);

      expect(res.status).toBe(307);
      expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
        res.headers.get("location"),
      );
      expectNoIndexHeader(res);
    }
  });

  it("returns 401 JSON {'error':'unauthorized'} with X-Robots-Tag for signed-out /api/* paths in AT-1 verbatim", async () => {
    setupMockAuth(null);

    for (const path of ["/api/anything", "/api/editions-admin"]) {
      const req = new NextRequest(`${APP_ORIGIN}${path}`);
      const res = await middleware(req);

      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
      expectNoIndexHeader(res);
    }
  });

  it("lets public paths (/signin, /demo, /auth/callback, /api/editions) pass through when signed out with X-Robots-Tag", async () => {
    setupMockAuth(null);

    for (const path of [
      "/signin",
      "/signin/",
      "/demo",
      "/demo/",
      "/auth/callback",
      "/api/editions",
    ]) {
      const req = new NextRequest(`${APP_ORIGIN}${path}`);
      const res = await middleware(req);

      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expectNoIndexHeader(res);
    }
  });

  it("lets allowlisted user through to /archive without calling signOut (AT-3)", async () => {
    for (const email of ["owner@example.com", "  Owner@Example.com "]) {
      const { getUser, signOut } = setupMockAuth({
        id: "11111111-1111-4111-8111-111111111111",
        email,
      });

      const req = new NextRequest(`${APP_ORIGIN}/archive`);
      const res = await middleware(req);

      expect(getUser).toHaveBeenCalledTimes(1);
      expect(signOut).not.toHaveBeenCalled();
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expectNoIndexHeader(res);
    }
  });

  it("signs out a valid non-allowlisted user and returns 307 /signin for pages and 401 for /api/* (AT-3)", async () => {
    const pageAuth = setupMockAuth({
      id: "22222222-2222-4222-8222-222222222222",
      email: "other@example.com",
    });
    const pageRes = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));

    expect(pageAuth.signOut).toHaveBeenCalledTimes(1);
    expect(pageRes.status).toBe(307);
    expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
      pageRes.headers.get("location"),
    );
    expectNoIndexHeader(pageRes);

    const apiAuth = setupMockAuth({
      id: "22222222-2222-4222-8222-222222222222",
      email: "owner+tag@example.com",
    });
    const apiRes = await middleware(
      new NextRequest(`${APP_ORIGIN}/api/anything`),
    );

    expect(apiAuth.signOut).toHaveBeenCalledTimes(1);
    expect(apiRes.status).toBe(401);
    await expect(apiRes.json()).resolves.toEqual({ error: "unauthorized" });
    expectNoIndexHeader(apiRes);
  });

  it("never trusts getSession() when server-validated getUser() returns null", async () => {
    const { getUser } = setupMockAuth(null);

    const res = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(307);
  });

  it("prevents Host / X-Forwarded-Host / Origin spoofing from changing redirect Location", async () => {
    setupMockAuth(null);

    const req = new NextRequest("https://evil-url-host.example/archive", {
      headers: {
        host: "evil-host-header.example",
        "x-forwarded-host": "evil-xfh.example",
        "x-forwarded-proto": "http",
        origin: "https://evil-origin.example",
      },
    });
    const res = await middleware(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(location);
    expect(location).not.toContain("evil");
  });

  it("fails closed when Supabase public env is missing even if reader allowlist is configured", async () => {
    setupMockAuth({
      id: "11111111-1111-4111-8111-111111111111",
      email: ALLOWED_EMAIL,
    });
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    const page = await middleware(new NextRequest(`${APP_ORIGIN}/archive`));
    expect(page.status).toBe(307);
    expect(createMiddlewareClient).not.toHaveBeenCalled();

    const api = await middleware(
      new NextRequest(`${APP_ORIGIN}/api/anything`),
    );
    expect(api.status).toBe(401);
    expect(createMiddlewareClient).not.toHaveBeenCalled();
  });

  it("fails closed when reader allowlist env and APP_ORIGIN are missing, even for an authenticated user", async () => {
    setupMockAuth({
      id: "11111111-1111-4111-8111-111111111111",
      email: ALLOWED_EMAIL,
    });

    delete process.env.ALLOWED_EMAIL;
    const missingEmailPage = await middleware(
      new NextRequest(`${APP_ORIGIN}/archive`),
    );
    expect(missingEmailPage.status).toBe(307);

    const missingEmailApi = await middleware(
      new NextRequest(`${APP_ORIGIN}/api/anything`),
    );
    expect(missingEmailApi.status).toBe(401);

    process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
    delete process.env.APP_ORIGIN;

    const missingOriginPage = await middleware(
      new NextRequest("https://evil-url-host.example/archive", {
        headers: {
          host: "evil-host-header.example",
          "x-forwarded-host": "evil-xfh.example",
        },
      }),
    );
    expectAbsoluteSigninRedirect(missingOriginPage);

    const missingOriginApi = await middleware(
      new NextRequest("https://evil-url-host.example/api/anything"),
    );
    expect(missingOriginApi.status).toBe(401);
  });

  it("exports an anchored matcher excluding only exact _next/static/*, _next/image, favicon.ico, and robots.txt (spec F, AT-21)", () => {
    expect(config).toBeDefined();
    expect(config.matcher).toBeDefined();

    // Excluded static/framework paths
    for (const excluded of [
      "/_next/static/chunks/main.js",
      "/_next/static/chunks/a.js",
      "/_next/image",
      "/_next/image?url=x",
      "/favicon.ico",
      "/robots.txt",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: excluded }),
        `unstable_doesMiddlewareMatch(${excluded})`,
      ).toBe(false);
    }

    // Anchoring check: look-alike suffixes/subpaths MUST run middleware (auth-gated)
    for (const mustRun of [
      "/robots.txt.evil",
      "/robots.txtx",
      "/favicon.ico.html",
      "/favicon.icox",
      "/_next/staticx",
      "/_next/imagex",
      "/_next/image/x",
      "/",
      "/archive",
      "/signin",
      "/api/editions",
      "/api/anything",
      "/leak.png",
      "/diagram.svg",
      "/manifest.json",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: mustRun }),
        `unstable_doesMiddlewareMatch(${mustRun})`,
      ).toBe(true);
      expect(matchesMiddlewareConfig(mustRun), `regex(${mustRun})`).toBe(true);
    }
  });

  it("lets /auth/google and /auth/google/ pass through when signed out and protects variants with 307 /signin (spec D, AT-G4)", async () => {
    setupMockAuth(null);

    for (const publicPath of ["/auth/google", "/auth/google/"]) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: publicPath }),
        `matcher(${publicPath})`,
      ).toBe(true);
      const res = await middleware(new NextRequest(`${APP_ORIGIN}${publicPath}`));

      expect(res.status, publicPath).toBe(200);
      expect(res.headers.get("x-middleware-next"), publicPath).toBe("1");
      expectNoIndexHeader(res);
    }

    for (const protectedVariant of [
      "/auth/googleX",
      "/auth/google/x",
      "/AUTH/google",
    ]) {
      const res = await middleware(
        new NextRequest(`${APP_ORIGIN}${protectedVariant}`),
      );

      expect(res.status, protectedVariant).toBe(307);
      expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
        res.headers.get("location"),
      );
      expectNoIndexHeader(res);
    }
  });

  it.each([
    { label: "APP_ORIGIN unset", appOrigin: undefined as string | undefined },
    { label: "APP_ORIGIN invalid", appOrigin: "not-a-valid-origin" },
  ])(
    "redirects with absolute Location /signin when $label on preview-like config",
    async ({ appOrigin }) => {
      setupMockAuth(null);
      if (appOrigin === undefined) {
        delete process.env.APP_ORIGIN;
      } else {
        process.env.APP_ORIGIN = appOrigin;
      }
      // Supabase + allowlist set, APP_ORIGIN missing/invalid — matches Vercel preview.
      process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";

      const previewOrigin = "https://caughtup-git-cursor-reader.vercel.app";

      for (const path of ["/", "/settings"]) {
        const res = await middleware(new NextRequest(`${previewOrigin}${path}`));
        expectAbsoluteSigninRedirect(res);
        const location = res.headers.get("location")!;
        expect(() => new URL(location)).not.toThrow();
        expect(new URL(location).pathname.replace(/\/$/, "")).toBe("/signin");
      }
    },
  );

  it("rejects a valid non-allowlisted session on /archive, /e/2026-11-24/morning (307 /signin + signOut) and /api/anything (401 + signOut) (AT-G2)", async () => {
    for (const pagePath of ["/archive", "/e/2026-11-24/morning"]) {
      const { signOut } = setupMockAuth({
        id: "33333333-3333-4333-8333-333333333333",
        email: "other@example.com",
      });
      const res = await middleware(new NextRequest(`${APP_ORIGIN}${pagePath}`));

      expect(signOut, pagePath).toHaveBeenCalledTimes(1);
      expect(res.status, pagePath).toBe(307);
      expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
        res.headers.get("location"),
      );
      expectNoIndexHeader(res);
    }

    const apiAuth = setupMockAuth({
      id: "33333333-3333-4333-8333-333333333333",
      email: "other@example.com",
    });
    const apiRes = await middleware(
      new NextRequest(`${APP_ORIGIN}/api/anything`),
    );

    expect(apiAuth.signOut).toHaveBeenCalledTimes(1);
    expect(apiRes.status).toBe(401);
    await expect(apiRes.json()).resolves.toEqual({ error: "unauthorized" });
    expectNoIndexHeader(apiRes);
  });
});
