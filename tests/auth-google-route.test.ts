import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_STORE_HEADERS } from "@/lib/supabase/cookie-options";
import * as authGoogleRoute from "@/app/auth/google/route";

type MockCookieEntry = {
  name: string;
  value: string;
  options?: Record<string, unknown>;
};

const {
  mockSignInWithOAuth,
  mockCreateClient,
  mockSupabase,
  mockCookieMap,
  mockCookieStore,
} = vi.hoisted(() => {
  const signInWithOAuth = vi.fn();
  const supabase = {
    auth: {
      signInWithOAuth,
    },
  };
  const createClient = vi.fn(async () => supabase);
  const cookieMap = new Map<string, MockCookieEntry>();
  const cookieStore = {
    getAll: vi.fn(() =>
      Array.from(cookieMap.values()).map(({ name, value }) => ({
        name,
        value,
      })),
    ),
    get: vi.fn((name: string) => {
      const entry = cookieMap.get(name);
      return entry ? { name: entry.name, value: entry.value } : undefined;
    }),
    set: vi.fn(
      (name: string, value: string, options?: Record<string, unknown>) => {
        cookieMap.set(name, { name, value, options });
      },
    ),
    delete: vi.fn((name: string) => {
      cookieMap.delete(name);
    }),
  };
  return {
    mockSignInWithOAuth: signInWithOAuth,
    mockCreateClient: createClient,
    mockSupabase: supabase,
    mockCookieMap: cookieMap,
    mockCookieStore: cookieStore,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: mockCreateClient,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => mockSupabase),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mockCookieStore),
}));

const { GET } = authGoogleRoute;

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "owner@example.com";
const SUPABASE_URL = "https://example.supabase.co";
const FLOW_ID = "0123456789abcdef0123456789abcdef";
const VALID_AUTHORIZE_URL =
  `${SUPABASE_URL}/auth/v1/authorize?provider=google` +
  `&redirect_to=${encodeURIComponent(`${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`)}` +
  "&code_challenge=pkce-challenge-123&code_challenge_method=s256";

function expectNoStoreAndSecurityHeaders(res: Response) {
  expect(res.headers.get("cache-control")).toBe(
    NO_STORE_HEADERS["Cache-Control"],
  );
  expect(res.headers.get("expires")).toBe(NO_STORE_HEADERS.Expires);
  expect(res.headers.get("pragma")).toBe(NO_STORE_HEADERS.Pragma);
  expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("content-security-policy") ?? "").toContain(
    "frame-ancestors 'none'",
  );
}

describe("GET /auth/google (spec A, AT-G1, AT-G4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");

    mockSignInWithOAuth.mockResolvedValue({
      data: { provider: "google", url: VALID_AUTHORIZE_URL },
      error: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exports dynamic='force-dynamic' and only the GET HTTP handler (spec A.1)", () => {
    expect(authGoogleRoute.dynamic).toBe("force-dynamic");
    expect(typeof GET).toBe("function");

    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      expect(method in authGoogleRoute, method).toBe(false);
    }
  });

  it("fails closed when ALLOW_GOOGLE_SIGNIN is not true", async () => {
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "false");
    const res = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));
    expect(mockSignInWithOAuth).not.toHaveBeenCalled();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=unavailable`);
  });

  it("calls signInWithOAuth once with exact Google PKCE options, returns 307 to authorize URL with no-store and noindex headers (AT-G1)", async () => {
    const res = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));

    expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1);
    const callArg = mockSignInWithOAuth.mock.calls[0]?.[0];
    expect(callArg).toEqual({
      provider: "google",
      options: {
        redirectTo: `${APP_ORIGIN}/auth/callback`,
        skipBrowserRedirect: true,
      },
    });
    expect(Object.keys(callArg).sort()).toEqual(["options", "provider"]);
    expect(Object.keys(callArg.options).sort()).toEqual([
      "redirectTo",
      "skipBrowserRedirect",
    ]);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(VALID_AUTHORIZE_URL);
    expectNoStoreAndSecurityHeaders(res);
  });

  it("ignores spoofed Host / X-Forwarded-Host / Origin / Referer headers and query params on both success and failure (AT-G1)", async () => {
    const req = new NextRequest(
      "https://evil.example/auth/google?next=//evil.example&login_hint=victim@example.com&prompt=consent",
      {
        headers: {
          host: "evil.example",
          "x-forwarded-host": "evil.example",
          origin: "https://evil.example",
          referer: "https://evil.example/signin",
        },
      },
    );

    const res = await GET(req);

    expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1);
    expect(mockSignInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: `${APP_ORIGIN}/auth/callback`,
        skipBrowserRedirect: true,
      },
    });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(VALID_AUTHORIZE_URL);

    mockSignInWithOAuth.mockResolvedValueOnce({
      data: { provider: "google", url: null },
      error: new Error("provider unavailable"),
    });
    const failRes = await GET(
      new NextRequest("https://evil.example/auth/google", {
        headers: {
          host: "evil.example",
          "x-forwarded-host": "evil.example",
          origin: "https://evil.example",
        },
      }),
    );

    expect(failRes.status).toBe(307);
    expect(failRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=unavailable`,
    );
    expect(failRes.headers.get("location")).not.toContain("evil");
    expectNoStoreAndSecurityHeaders(failRes);
  });

  it("fails closed to 307 /signin?error=unavailable without calling Supabase when allowlist env or APP_ORIGIN is blank or invalid (spec A.2)", async () => {
    for (const allowedEmail of ["", "   "]) {
      vi.clearAllMocks();
      vi.stubEnv("ALLOWED_EMAIL", allowedEmail);
      vi.stubEnv("ALLOWED_X_USER_ID", "");
      const res = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        `${APP_ORIGIN}/signin?error=unavailable`,
      );
      expect(mockCreateClient).not.toHaveBeenCalled();
      expect(mockSignInWithOAuth).not.toHaveBeenCalled();
      expectNoStoreAndSecurityHeaders(res);
    }

    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    for (const badOrigin of [
      "",
      "   ",
      "javascript:alert(1)",
      "https://your-app.example.com/extra",
    ]) {
      vi.clearAllMocks();
      vi.stubEnv("APP_ORIGIN", badOrigin);
      const res = await GET(
        new NextRequest("https://evil.example/auth/google", {
          headers: {
            host: "evil.example",
            "x-forwarded-host": "evil.example",
          },
        }),
      );

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("/signin?error=unavailable");
      expect(mockCreateClient).not.toHaveBeenCalled();
      expect(mockSignInWithOAuth).not.toHaveBeenCalled();
      expectNoStoreAndSecurityHeaders(res);
    }
  });

  it("redirects 307 to /signin?error=unavailable when signInWithOAuth returns any refused authorize URL (AT-G4)", async () => {
    const callbackUrl = encodeURIComponent(`${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`);
    const badUrls: ReadonlyArray<string | null | undefined> = [
      `https://evil.example/auth/v1/authorize?provider=google&redirect_to=${callbackUrl}`,
      `https://example.supabase.co.evil.example/auth/v1/authorize?provider=google&redirect_to=${callbackUrl}`,
      `https://x@example.supabase.co/auth/v1/authorize?provider=google&redirect_to=${callbackUrl}`,
      `${SUPABASE_URL}/auth/v1/authorizeX?provider=google&redirect_to=${callbackUrl}`,
      `${SUPABASE_URL}/auth/v1/token?provider=google&redirect_to=${callbackUrl}`,
      `${SUPABASE_URL}/auth/v1/authorize?provider=github&redirect_to=${callbackUrl}`,
      `${SUPABASE_URL}/auth/v1/authorize?redirect_to=${callbackUrl}`,
      `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(`https://evil.example/auth/callback?sb_flow_id=${FLOW_ID}`)}`,
      `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(`${APP_ORIGIN}/auth/callback?next=//evil.com`)}`,
      "javascript:alert(1)",
      "not a url",
      "",
      null,
      undefined,
    ];

    for (const badUrl of badUrls) {
      mockSignInWithOAuth.mockResolvedValueOnce({
        data: { provider: "google", url: badUrl },
        error: null,
      });

      const res = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));

      expect(res.status, String(badUrl)).toBe(307);
      expect(res.headers.get("location"), String(badUrl)).toBe(
        `${APP_ORIGIN}/signin?error=unavailable`,
      );
      expectNoStoreAndSecurityHeaders(res);
    }
  });

  it("redirects 307 to /signin?error=unavailable when signInWithOAuth errors or throws, or createClient throws (spec A.4)", async () => {
    mockSignInWithOAuth.mockResolvedValueOnce({
      data: { provider: "google", url: VALID_AUTHORIZE_URL },
      error: new Error("oauth error"),
    });
    const errorRes = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));
    expect(errorRes.status).toBe(307);
    expect(errorRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=unavailable`,
    );
    expectNoStoreAndSecurityHeaders(errorRes);

    mockSignInWithOAuth.mockRejectedValueOnce(new Error("network down"));
    const throwRes = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));
    expect(throwRes.status).toBe(307);
    expect(throwRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=unavailable`,
    );
    expectNoStoreAndSecurityHeaders(throwRes);

    mockCreateClient.mockRejectedValueOnce(new Error("supabase env missing"));
    const clientThrowRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/google`),
    );
    expect(clientThrowRes.status).toBe(307);
    expect(clientThrowRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=unavailable`,
    );
    expectNoStoreAndSecurityHeaders(clientThrowRes);
  });
});

describe("GET /auth/google method guard and Supabase URL check (fix round 1, F2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");

    mockSignInWithOAuth.mockResolvedValue({
      data: { provider: "google", url: VALID_AUTHORIZE_URL },
      error: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers HEAD (which Next aliases to GET) with 405, Allow: GET, no-store and security headers, before creating any client or setting a cookie", async () => {
    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/google`, { method: "HEAD" }),
    );

    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(mockCreateClient).not.toHaveBeenCalled();
    expect(mockSignInWithOAuth).not.toHaveBeenCalled();
    expectNoStoreAndSecurityHeaders(res);

    // HEAD stays un-exported; the guard lives inside GET.
    expect("HEAD" in authGoogleRoute).toBe(false);
  });

  it("still answers a real GET with the 307 to the authorize URL", async () => {
    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/google`, { method: "GET" }),
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(VALID_AUTHORIZE_URL);
    expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1);
  });

  it("fails closed to 307 /signin?error=unavailable without calling createClient when NEXT_PUBLIC_SUPABASE_URL is missing or invalid", async () => {
    const badSupabaseUrls: ReadonlyArray<string | undefined> = [
      undefined,
      "",
      "   ",
      "not-a-url",
      "javascript:alert(1)",
      "ftp://example.supabase.co",
      `${SUPABASE_URL}/extra`,
      "https://user:pass@example.supabase.co",
    ];

    for (const badUrl of badSupabaseUrls) {
      vi.clearAllMocks();
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", badUrl);

      const res = await GET(new NextRequest(`${APP_ORIGIN}/auth/google`));

      const label = String(badUrl);
      expect(res.status, label).toBe(307);
      expect(res.headers.get("location"), label).toBe(
        `${APP_ORIGIN}/signin?error=unavailable`,
      );
      expect(mockCreateClient, label).not.toHaveBeenCalled();
      expect(mockSignInWithOAuth, label).not.toHaveBeenCalled();
      expect(res.headers.get("set-cookie"), label).toBeNull();
      expectNoStoreAndSecurityHeaders(res);
    }
  });
});

describe("GET /auth/google PKCE verifier cookie cleanup (AT-C2, spec G)", () => {
  const STORAGE_KEY = "sb-example-auth-token";
  const FIXED_VERIFIER = `${STORAGE_KEY}-code-verifier`;
  const FLOW_VERIFIER = `${STORAGE_KEY}-flow-AbCd1234_xy-90-code-verifier`;
  const FLOWS_VERIFIER = `${STORAGE_KEY}-flows-code-verifier`;
  const STALE_REQ_VERIFIER = `${STORAGE_KEY}-flow-StaleFlow99-code-verifier`;
  const WRITTEN_VERIFIERS: ReadonlyArray<readonly [string, string]> = [
    [FIXED_VERIFIER, "verifier-fixed-val"],
    [FLOW_VERIFIER, "verifier-flow-val"],
    [FLOWS_VERIFIER, "verifier-flows-val"],
  ];

  function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function writeSupabaseVerifiersToStore() {
    for (const [name, value] of WRITTEN_VERIFIERS) {
      mockCookieStore.set(name, value, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        maxAge: 34560000,
      });
    }
  }

  function makeRequestWithCookies(
    entries: ReadonlyArray<readonly [string, string]>,
    init?: { method?: string },
  ): NextRequest {
    mockCookieMap.clear();
    for (const [name, value] of entries) {
      mockCookieMap.set(name, { name, value });
    }
    const cookieHeader = entries.map(([k, v]) => `${k}=${v}`).join("; ");
    return new NextRequest(`${APP_ORIGIN}/auth/google`, {
      method: init?.method ?? "GET",
      headers: cookieHeader ? { cookie: cookieHeader } : undefined,
    });
  }

  function expectExpiredVerifierCookie(
    setCookies: readonly string[],
    name: string,
    label?: string,
  ) {
    const matching = setCookies.filter((h) => h.startsWith(`${name}=`));
    expect(matching, `${label ?? ""} ${name}`).toHaveLength(1);
    const header = matching[0]!;
    expect(header, `${label ?? ""} ${name}`).toMatch(
      new RegExp(`^${escapeRegExp(name)}=;`),
    );
    expect(header, `${label ?? ""} ${name}`).toMatch(/;\s*Max-Age=0(?:;|$)/i);
    expect(header, `${label ?? ""} ${name}`).toMatch(/;\s*Path=\/(?:;|$)/i);
    expect(header, `${label ?? ""} ${name}`).toMatch(/;\s*HttpOnly(?:;|$)/i);
    expect(header, `${label ?? ""} ${name}`).toMatch(
      /;\s*SameSite=lax(?:;|$)/i,
    );
    expect(header, `${label ?? ""} ${name}`).toMatch(/;\s*Secure(?:;|$)/i);
  }

  function expectNoNonZeroVerifierCookies(
    setCookies: readonly string[],
    label?: string,
  ) {
    for (const header of setCookies) {
      if (header.includes("-code-verifier")) {
        expect(header, label).toMatch(/;\s*Max-Age=0(?:;|$)/i);
        expect(header, label).not.toMatch(/;\s*Max-Age=[1-9]/i);
      }
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockCookieMap.clear();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");

    mockSignInWithOAuth.mockImplementation(async () => {
      writeSupabaseVerifiersToStore();
      return {
        data: { provider: "google", url: VALID_AUTHORIZE_URL },
        error: null,
      };
    });
  });

  afterEach(() => {
    mockCookieMap.clear();
    vi.unstubAllEnvs();
  });

  it("sets Max-Age=600 (never 34560000) with auth attributes on all three verifier cookies on success, and writes no other cookie (AT-C2, spec G.1)", async () => {
    const req = makeRequestWithCookies([
      [STORAGE_KEY, "session-placeholder"],
      ["theme", "dark"],
    ]);

    const res = await GET(req);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(VALID_AUTHORIZE_URL);
    expectNoStoreAndSecurityHeaders(res);

    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(WRITTEN_VERIFIERS.length);

    for (const [name, value] of WRITTEN_VERIFIERS) {
      const matching = setCookies.filter((h) => h.startsWith(`${name}=`));
      expect(matching, name).toHaveLength(1);
      const header = matching[0]!;
      expect(header, name).toMatch(
        new RegExp(`^${escapeRegExp(name)}=${escapeRegExp(value)}(?:;|$)`),
      );
      expect(header, name).toMatch(/;\s*Max-Age=600(?:;|$)/i);
      expect(header, name).not.toMatch(/34560000/);
      expect(header, name).toMatch(/;\s*Path=\/(?:;|$)/i);
      expect(header, name).toMatch(/;\s*HttpOnly(?:;|$)/i);
      expect(header, name).toMatch(/;\s*SameSite=lax(?:;|$)/i);
      expect(header, name).toMatch(/;\s*Secure(?:;|$)/i);
    }

    expect(setCookies.some((h) => h.includes("34560000"))).toBe(false);
    expect(setCookies.some((h) => h.startsWith(`${STORAGE_KEY}=`))).toBe(false);
    expect(setCookies.some((h) => h.startsWith("theme="))).toBe(false);
  });

  it("expires a request verifier cookie with Max-Age=0 on early unavailable exits (blank ALLOWED_EMAIL, invalid APP_ORIGIN, invalid NEXT_PUBLIC_SUPABASE_URL) without expiring the session cookie (AT-C2, spec G.2)", async () => {
    const earlyExits: ReadonlyArray<{
      label: string;
      envKey: string;
      envValue: string;
      expectedLocation: string;
    }> = [
      {
        label: "blank ALLOWED_EMAIL",
        envKey: "ALLOWED_EMAIL",
        envValue: "",
        expectedLocation: `${APP_ORIGIN}/signin?error=unavailable`,
      },
      {
        label: "whitespace ALLOWED_EMAIL",
        envKey: "ALLOWED_EMAIL",
        envValue: "   ",
        expectedLocation: `${APP_ORIGIN}/signin?error=unavailable`,
      },
      {
        label: "blank APP_ORIGIN",
        envKey: "APP_ORIGIN",
        envValue: "",
        expectedLocation: "/signin?error=unavailable",
      },
      {
        label: "invalid NEXT_PUBLIC_SUPABASE_URL",
        envKey: "NEXT_PUBLIC_SUPABASE_URL",
        envValue: "not-a-url",
        expectedLocation: `${APP_ORIGIN}/signin?error=unavailable`,
      },
    ];

    for (const exit of earlyExits) {
      vi.clearAllMocks();
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
      vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
      vi.stubEnv("ALLOWED_X_USER_ID", "");
      vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
      vi.stubEnv(exit.envKey, exit.envValue);
      if (exit.envKey === "ALLOWED_EMAIL") {
        vi.stubEnv("ALLOWED_X_USER_ID", "");
      }

      const req = makeRequestWithCookies([
        [STALE_REQ_VERIFIER, "stale-verifier-val"],
        [STORAGE_KEY, "session-placeholder"],
      ]);

      const res = await GET(req);

      expect(res.status, exit.label).toBe(307);
      expect(res.headers.get("location"), exit.label).toBe(
        exit.expectedLocation,
      );
      expect(mockCreateClient, exit.label).not.toHaveBeenCalled();
      expect(mockSignInWithOAuth, exit.label).not.toHaveBeenCalled();
      expectNoStoreAndSecurityHeaders(res);

      const setCookies = res.headers.getSetCookie();
      expectExpiredVerifierCookie(setCookies, STALE_REQ_VERIFIER, exit.label);
      expectNoNonZeroVerifierCookies(setCookies, exit.label);
      expect(
        setCookies.some((h) => h.startsWith(`${STORAGE_KEY}=`)),
        exit.label,
      ).toBe(false);
    }
  });

  it("expires every written and request verifier cookie with Max-Age=0 on OAuth unavailable exits (error, throw, createClient throw, missing url, refused URL) (AT-C2, spec G.2)", async () => {
    const oauthExits: ReadonlyArray<{
      label: string;
      setup: () => void;
      expectWrittenExpired: boolean;
    }> = [
      {
        label: "signInWithOAuth returns error",
        setup: () => {
          mockSignInWithOAuth.mockImplementationOnce(async () => {
            writeSupabaseVerifiersToStore();
            return {
              data: { provider: "google", url: VALID_AUTHORIZE_URL },
              error: new Error("oauth error"),
            };
          });
        },
        expectWrittenExpired: true,
      },
      {
        label: "signInWithOAuth throws after writing verifiers",
        setup: () => {
          mockSignInWithOAuth.mockImplementationOnce(async () => {
            writeSupabaseVerifiersToStore();
            throw new Error("network down");
          });
        },
        expectWrittenExpired: true,
      },
      {
        label: "createClient throws",
        setup: () => {
          mockCreateClient.mockRejectedValueOnce(
            new Error("supabase env missing"),
          );
        },
        expectWrittenExpired: false,
      },
      {
        label: "signInWithOAuth returns missing url",
        setup: () => {
          mockSignInWithOAuth.mockImplementationOnce(async () => {
            writeSupabaseVerifiersToStore();
            return {
              data: { provider: "google", url: null },
              error: null,
            };
          });
        },
        expectWrittenExpired: true,
      },
      {
        label: "signInWithOAuth returns refused authorize URL",
        setup: () => {
          mockSignInWithOAuth.mockImplementationOnce(async () => {
            writeSupabaseVerifiersToStore();
            return {
              data: {
                provider: "google",
                url: `https://evil.example/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(`${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`)}`,
              },
              error: null,
            };
          });
        },
        expectWrittenExpired: true,
      },
    ];

    for (const exit of oauthExits) {
      exit.setup();
      const req = makeRequestWithCookies([
        [STALE_REQ_VERIFIER, "stale-verifier-val"],
        [STORAGE_KEY, "session-placeholder"],
      ]);

      const res = await GET(req);

      expect(res.status, exit.label).toBe(307);
      expect(res.headers.get("location"), exit.label).toBe(
        `${APP_ORIGIN}/signin?error=unavailable`,
      );
      expectNoStoreAndSecurityHeaders(res);

      const setCookies = res.headers.getSetCookie();
      expectExpiredVerifierCookie(setCookies, STALE_REQ_VERIFIER, exit.label);
      if (exit.expectWrittenExpired) {
        for (const [name] of WRITTEN_VERIFIERS) {
          expectExpiredVerifierCookie(setCookies, name, exit.label);
        }
      }
      expectNoNonZeroVerifierCookies(setCookies, exit.label);
      expect(
        setCookies.some((h) => h.startsWith(`${STORAGE_KEY}=`)),
        exit.label,
      ).toBe(false);
    }
  });

  it("emits no verifier Set-Cookie on an unavailable exit when no verifier cookies exist (AT-C2)", async () => {
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", "");
    vi.stubEnv("ALLOWED_X_USER_ID", "");
    const req = makeRequestWithCookies([[STORAGE_KEY, "session-placeholder"]]);

    const res = await GET(req);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=unavailable`,
    );
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("HEAD still answers 405 with no Set-Cookie even when the request carries in-flight verifier cookies (AT-C2, spec G.3)", async () => {
    const req = makeRequestWithCookies(
      [
        [STALE_REQ_VERIFIER, "stale-verifier-val"],
        [FIXED_VERIFIER, "in-flight-val"],
      ],
      { method: "HEAD" },
    );

    const res = await GET(req);

    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(mockCreateClient).not.toHaveBeenCalled();
    expect(mockSignInWithOAuth).not.toHaveBeenCalled();
    expectNoStoreAndSecurityHeaders(res);
  });
});
