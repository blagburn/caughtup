import { NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expireVerifierCookies,
  isPkceVerifierCookieName,
  PKCE_VERIFIER_MAX_AGE_SECONDS,
} from "@/app/auth/pkce-cookies";

const PROJECT_REF = "example";
const STORAGE_KEY = `sb-${PROJECT_REF}-auth-token`;
const FIXED_VERIFIER = `${STORAGE_KEY}-code-verifier`;
const FLOW_VERIFIER = `${STORAGE_KEY}-flow-AbCd1234_xy-90-code-verifier`;
const FLOWS_VERIFIER = `${STORAGE_KEY}-flows-code-verifier`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expectExpiredCookieHeader(
  header: string,
  name: string,
  opts: { secure: boolean },
) {
  expect(header, name).toMatch(new RegExp(`^${escapeRegExp(name)}=;`));
  expect(header, name).toMatch(/;\s*Max-Age=0(?:;|$)/i);
  expect(header, name).toMatch(/;\s*Path=\/(?:;|$)/i);
  expect(header, name).toMatch(/;\s*HttpOnly(?:;|$)/i);
  expect(header, name).toMatch(/;\s*SameSite=lax(?:;|$)/i);
  if (opts.secure) {
    expect(header, name).toMatch(/;\s*Secure(?:;|$)/i);
  } else {
    expect(header, name).not.toMatch(/;\s*Secure(?:;|$)/i);
  }
}

describe("PKCE verifier cookie helpers (AT-C1, spec V)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exports PKCE_VERIFIER_MAX_AGE_SECONDS = 600", () => {
    expect(PKCE_VERIFIER_MAX_AGE_SECONDS).toBe(600);
  });

  it("matches the three prod-shaped verifier cookie names, their .0 chunks, and valid matcher boundaries", () => {
    const validNames: readonly string[] = [
      FIXED_VERIFIER,
      FLOW_VERIFIER,
      FLOWS_VERIFIER,
      `${FIXED_VERIFIER}.0`,
      `${FLOW_VERIFIER}.0`,
      `${FLOWS_VERIFIER}.0`,
      `${FIXED_VERIFIER}.12`,
      `sb-a-auth-token-code-verifier`,
      `sb-${"a".repeat(64)}-auth-token-code-verifier`,
      `${STORAGE_KEY}-flow-12345678-code-verifier`,
      `${STORAGE_KEY}-flow-${"A".repeat(64)}-code-verifier`,
    ];

    for (const name of validNames) {
      expect(isPkceVerifierCookieName(name), name).toBe(true);
    }
  });

  it("rejects session cookies, chunks, short/long flowIds, uppercase refs, spaces/semicolons, 300-char names, and other cookies", () => {
    const threeHundredCharName = `sb-${"a".repeat(272)}-auth-token-code-verifier`;
    expect(threeHundredCharName.length).toBe(300);

    const invalidNames: readonly string[] = [
      STORAGE_KEY,
      `${STORAGE_KEY}.0`,
      `${STORAGE_KEY}.1`,
      "sb-x-auth-token-flow-short-code-verifier",
      `${STORAGE_KEY}-flow-1234567-code-verifier`,
      `${STORAGE_KEY}-flow-${"a".repeat(65)}-code-verifier`,
      "other-code-verifier",
      "sb-REF-auth-token-code-verifier",
      "sb-Exampleprojectref-auth-token-code-verifier",
      `${FIXED_VERIFIER} `,
      ` ${FIXED_VERIFIER}`,
      `${FIXED_VERIFIER}; Path=/`,
      `${STORAGE_KEY}-flow-abcd 1234-code-verifier`,
      `${STORAGE_KEY}-flow-abcd;1234-code-verifier`,
      threeHundredCharName,
      `sb-${"a".repeat(65)}-auth-token-code-verifier`,
      `${FIXED_VERIFIER}.100`,
      `${FIXED_VERIFIER}\n`,
      `${FIXED_VERIFIER}-extra`,
      "sb--auth-token-code-verifier",
      "sb-bad-ref-auth-token-code-verifier",
      "",
    ];

    for (const name of invalidNames) {
      expect(isPkceVerifierCookieName(name), name).toBe(false);
    }
  });

  it("expireVerifierCookies emits Max-Age=0 with empty value and auth attributes in production, and ignores non-matching names", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "https://your-app.example.com");

    const res = NextResponse.next();
    expireVerifierCookies(res, [
      FIXED_VERIFIER,
      FLOW_VERIFIER,
      FLOWS_VERIFIER,
      `${FLOW_VERIFIER}.0`,
      STORAGE_KEY,
      `${STORAGE_KEY}.0`,
      `${STORAGE_KEY}.1`,
      "other-code-verifier",
      "sb-REF-auth-token-code-verifier",
      "sb-x-auth-token-flow-short-code-verifier",
      "theme",
    ]);

    const setCookies = res.headers.getSetCookie();
    const expectedExpired = [
      FIXED_VERIFIER,
      FLOW_VERIFIER,
      FLOWS_VERIFIER,
      `${FLOW_VERIFIER}.0`,
    ];
    expect(setCookies).toHaveLength(expectedExpired.length);

    for (const name of expectedExpired) {
      const header = setCookies.find((h) => h.startsWith(`${name}=`));
      expect(header, name).toBeDefined();
      expectExpiredCookieHeader(header!, name, { secure: true });
    }

    for (const ignored of [
      STORAGE_KEY,
      `${STORAGE_KEY}.0`,
      `${STORAGE_KEY}.1`,
      "other-code-verifier",
      "sb-REF-auth-token-code-verifier",
      "theme",
    ]) {
      expect(
        setCookies.some((h) => h.startsWith(`${ignored}=`)),
        ignored,
      ).toBe(false);
    }
  });

  it("expireVerifierCookies sets Secure if and only if authCookieOptions().secure is true", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");

    const devRes = NextResponse.next();
    expireVerifierCookies(devRes, [FIXED_VERIFIER]);
    const devHeaders = devRes.headers.getSetCookie();
    expect(devHeaders).toHaveLength(1);
    expectExpiredCookieHeader(devHeaders[0]!, FIXED_VERIFIER, {
      secure: false,
    });

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");

    const prodRes = NextResponse.next();
    expireVerifierCookies(prodRes, [FIXED_VERIFIER]);
    const prodHeaders = prodRes.headers.getSetCookie();
    expect(prodHeaders).toHaveLength(1);
    expectExpiredCookieHeader(prodHeaders[0]!, FIXED_VERIFIER, {
      secure: true,
    });
  });

  it("expireVerifierCookies emits nothing for non-matching names and preserves existing non-verifier cookies on the response", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "https://your-app.example.com");

    const emptyRes = NextResponse.next();
    expireVerifierCookies(emptyRes, [STORAGE_KEY, "other-code-verifier"]);
    expect(emptyRes.headers.getSetCookie()).toEqual([]);

    const resWithSession = NextResponse.next();
    resWithSession.cookies.set(STORAGE_KEY, "session-placeholder", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      maxAge: 34560000,
    });
    expireVerifierCookies(resWithSession, [STORAGE_KEY, FIXED_VERIFIER]);

    const setCookies = resWithSession.headers.getSetCookie();
    const sessionHeader = setCookies.find((h) =>
      h.startsWith(`${STORAGE_KEY}=`),
    );
    expect(sessionHeader).toBeDefined();
    expect(sessionHeader).toMatch(/;\s*Max-Age=34560000(?:;|$)/i);

    const verifierHeader = setCookies.find((h) =>
      h.startsWith(`${FIXED_VERIFIER}=`),
    );
    expect(verifierHeader).toBeDefined();
    expectExpiredCookieHeader(verifierHeader!, FIXED_VERIFIER, {
      secure: true,
    });
  });
});
