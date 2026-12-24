import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_CSP, buildPageCsp, generateNonce } from "@/lib/csp";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";
import { middleware } from "../middleware";
import { TEST_APP_ORIGIN } from "./publish-fixtures";

vi.mock("@/lib/supabase/middleware-client", () => ({
  createMiddlewareClient: vi.fn(),
}));

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LAYOUT_PATH = path.join(REPO_ROOT, "src", "app", "layout.tsx");
const ALLOWED_EMAIL = "owner@example.com";

function mockMiddlewareUser(email: string | null) {
  vi.mocked(createMiddlewareClient).mockReturnValue({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: email ? { id: "u-matt", email } : null },
        error: email ? null : new Error("no session"),
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  });
}

function parseDirectives(csp: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of csp.split(";")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx === -1) {
      map.set(trimmed, "");
    } else {
      map.set(trimmed.slice(0, spaceIdx), trimmed.slice(spaceIdx + 1).trim());
    }
  }
  return map;
}

function extractNonce(csp: string): string {
  const match = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp);
  expect(match, `Expected 'nonce-...' in CSP: ${csp}`).not.toBeNull();
  return match![1]!;
}

describe("Nonce CSP & middleware forwarding (spec E, AT-20)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
    vi.stubEnv("NODE_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("generateNonce returns 16 random bytes as base64 and differs across calls (AT-20)", () => {
    const n1 = generateNonce();
    const n2 = generateNonce();
    expect(n1).not.toBe(n2);
    expect(n1).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(Buffer.from(n1, "base64").byteLength).toBe(16);
    expect(Buffer.from(n2, "base64").byteLength).toBe(16);
  });

  it("buildPageCsp includes every required directive, omits 'unsafe-inline' in script-src, and gates 'unsafe-eval' on development (AT-20)", () => {
    const prodCsp = buildPageCsp("dGVzdC1ub25jZS0xNmJ5dA==", "production");
    const prod = parseDirectives(prodCsp);

    expect(prod.get("default-src")).toBe("'self'");
    expect(prod.get("script-src")).toBe(
      "'self' 'nonce-dGVzdC1ub25jZS0xNmJ5dA==' 'strict-dynamic'",
    );
    expect(prod.get("script-src")).not.toContain("'unsafe-inline'");
    expect(prod.get("script-src")).not.toContain("'unsafe-eval'");
    expect(prod.get("style-src")).toBe("'self' 'unsafe-inline'");
    expect(prod.get("img-src")).toBe("'self' data: https://pbs.twimg.com");
    expect(prod.get("font-src")).toBe("'self'");
    expect(prod.get("connect-src")).toBe("'self'");
    expect(prod.get("frame-src")).toBe("'none'");
    expect(prod.get("frame-ancestors")).toBe("'none'");
    expect(prod.get("object-src")).toBe("'none'");
    expect(prod.get("base-uri")).toBe("'self'");
    expect(prod.get("form-action")).toBe("'self'");
    expect(prod.has("upgrade-insecure-requests")).toBe(true);

    const devCsp = buildPageCsp("dGVzdC1ub25jZS0xNmJ5dA==", "development");
    const dev = parseDirectives(devCsp);
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("script-src")).not.toContain("'unsafe-inline'");
  });

  it("middleware sets one nonce CSP on /signin and /archive, forwards x-nonce + CSP request headers, and rotates nonces per request (AT-20)", async () => {
    mockMiddlewareUser(null);
    const signin1 = await middleware(new NextRequest(`${TEST_APP_ORIGIN}/signin`));
    const signin2 = await middleware(new NextRequest(`${TEST_APP_ORIGIN}/signin`));

    const csp1 = signin1.headers.get("content-security-policy") ?? "";
    const csp2 = signin2.headers.get("content-security-policy") ?? "";
    expect(csp1).not.toContain(",");
    expect(csp2).not.toContain(",");

    const nonce1 = extractNonce(csp1);
    const nonce2 = extractNonce(csp2);
    expect(nonce1).not.toBe(nonce2);
    expect(Buffer.from(nonce1, "base64").byteLength).toBe(16);

    // Forwarded request headers on /signin pass-through
    expect(signin1.headers.get("x-middleware-request-x-nonce")).toBe(nonce1);
    expect(
      signin1.headers.get("x-middleware-request-content-security-policy"),
    ).toBe(csp1);

    // Authenticated /archive pass-through
    mockMiddlewareUser(ALLOWED_EMAIL);
    const archiveRes = await middleware(
      new NextRequest(`${TEST_APP_ORIGIN}/archive`),
    );
    const archiveCsp = archiveRes.headers.get("content-security-policy") ?? "";
    const archiveNonce = extractNonce(archiveCsp);
    expect(archiveNonce).not.toBe(nonce1);
    expect(archiveCsp).toContain("'strict-dynamic'");
    expect(archiveCsp).toContain("default-src 'self'");
    expect(parseDirectives(archiveCsp).get("script-src") ?? "").not.toContain(
      "'unsafe-inline'",
    );
    expect(archiveCsp).not.toContain("'unsafe-eval'");
    expect(archiveRes.headers.get("x-middleware-request-x-nonce")).toBe(
      archiveNonce,
    );
    expect(
      archiveRes.headers.get("x-middleware-request-content-security-policy"),
    ).toBe(archiveCsp);
  });

  it("middleware sets API_CSP on /api/* pass-through and 401 responses (spec E)", async () => {
    expect(API_CSP).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );

    mockMiddlewareUser(null);
    const editionsPass = await middleware(
      new NextRequest(`${TEST_APP_ORIGIN}/api/editions`),
    );
    expect(editionsPass.headers.get("content-security-policy")).toBe(API_CSP);

    const api401 = await middleware(
      new NextRequest(`${TEST_APP_ORIGIN}/api/anything`),
    );
    expect(api401.status).toBe(401);
    expect(api401.headers.get("content-security-policy")).toBe(API_CSP);
  });

  it("src/app/layout.tsx opts into dynamic rendering so HTML pages are never prerendered with a stale or missing nonce (spec E, AT-20)", () => {
    const layoutSource = readFileSync(LAYOUT_PATH, "utf8");
    const usesDynamicExport =
      /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/.test(layoutSource);
    const readsRequestHeaders =
      layoutSource.includes("next/headers") && /\bheaders\s*\(/.test(layoutSource);

    expect(usesDynamicExport || readsRequestHeaders).toBe(true);
  });
});
