import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/auth/callback/route";

type MockCookieEntry = {
  name: string;
  value: string;
  options?: Record<string, unknown>;
};

const {
  mockExchangeCodeForSession,
  mockGetUser,
  mockSignOut,
  mockSupabase,
  mockCookieMap,
  mockCookieStore,
} = vi.hoisted(() => {
  const exchangeCodeForSession = vi.fn();
  const getUser = vi.fn();
  const signOut = vi.fn();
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
    mockExchangeCodeForSession: exchangeCodeForSession,
    mockGetUser: getUser,
    mockSignOut: signOut,
    mockSupabase: {
      auth: {
        exchangeCodeForSession,
        getUser,
        signOut,
      },
    },
    mockCookieMap: cookieMap,
    mockCookieStore: cookieStore,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => mockSupabase),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mockCookieStore),
}));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "owner@example.com";

describe("GET /auth/callback (spec AT-3 & open-redirect protection)", () => {
  const originalAllowedEmail = process.env.ALLOWED_EMAIL;
  const originalAppOrigin = process.env.APP_ORIGIN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
    process.env.APP_ORIGIN = APP_ORIGIN;

    mockExchangeCodeForSession.mockResolvedValue({
      data: { session: {} },
      error: null,
    });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          identities: [
            { provider: "email", identity_data: { email: ALLOWED_EMAIL } },
          ],
        },
      },
      error: null,
    });
    mockSignOut.mockResolvedValue({ error: null });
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
  });

  it("exchanges code, verifies allowlist, and redirects to APP_ORIGIN + /archive when next=/archive or omitted", async () => {
    for (const query of ["?code=pkce-123", "?code=pkce-123&next=/archive"]) {
      mockSignOut.mockClear();
      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback${query}`),
      );

      expect([302, 303, 307]).toContain(res.status);
      expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
      expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
      expect(mockSignOut).not.toHaveBeenCalled();
    }
  });

  it("honors a safe internal relative next path", async () => {
    const res = await GET(
      new NextRequest(
        `${APP_ORIGIN}/auth/callback?code=pkce-123&next=${encodeURIComponent("/e/2026-11-20/morning")}`,
      ),
    );

    expect([302, 303, 307]).toContain(res.status);
    expect(res.headers.get("location")).toBe(
      `${APP_ORIGIN}/e/2026-11-20/morning`,
    );
  });

  it("clamps every unsafe next value from spec AT-3 verbatim to APP_ORIGIN + /archive", async () => {
    const unsafeNextParams: readonly string[] = [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "javascript:alert(1)",
      "/%2F%2Fevil.com",
    ];

    for (const rawNext of unsafeNextParams) {
      const url = new URL(`${APP_ORIGIN}/auth/callback`);
      url.searchParams.set("code", "pkce-123");
      url.searchParams.set("next", rawNext);

      const res = await GET(new NextRequest(url));
      expect([302, 303, 307]).toContain(res.status);
      expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    }
  });

  it("re-checks allowlist after exchange: signs out non-allowlisted user and redirects to /signin", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: "22222222-2222-4222-8222-222222222222",
          email: "other@example.com",
        },
      },
      error: null,
    });

    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123&next=/archive`),
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith("pkce-123");
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect([302, 303, 307]).toContain(res.status);
    expect(["/signin?error=not_allowed", `${APP_ORIGIN}/signin?error=not_allowed`]).toContain(
      res.headers.get("location"),
    );
  });

  it("redirects to /signin when code is missing or exchangeCodeForSession fails", async () => {
    const missingCodeRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback`),
    );
    expect([302, 303, 307]).toContain(missingCodeRes.status);
    expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
      missingCodeRes.headers.get("location"),
    );

    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { session: null },
      error: new Error("invalid grant"),
    });
    const badCodeRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=expired`),
    );
    expect([302, 303, 307]).toContain(badCodeRes.status);
    expect(["/signin?error=failed", `${APP_ORIGIN}/signin?error=failed`]).toContain(
      badCodeRes.headers.get("location"),
    );
  });

  it("ignores spoofed Host / X-Forwarded-Host / Origin headers on both success and failure redirects", async () => {
    const spoofedSuccess = await GET(
      new NextRequest(
        "https://evil-url-host.example/auth/callback?code=pkce-123&next=/archive",
        {
          headers: {
            host: "evil-header.example",
            "x-forwarded-host": "evil-xfh.example",
            origin: "https://evil-origin.example",
          },
        },
      ),
    );
    expect([302, 303, 307]).toContain(spoofedSuccess.status);
    expect(spoofedSuccess.headers.get("location")).toBe(
      `${APP_ORIGIN}/archive`,
    );

    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { session: null },
      error: new Error("invalid"),
    });
    const spoofedFailure = await GET(
      new NextRequest(
        "https://evil-url-host.example/auth/callback?code=bad",
        {
          headers: {
            host: "evil-header.example",
            "x-forwarded-host": "evil-xfh.example",
          },
        },
      ),
    );
    expect([302, 303, 307]).toContain(spoofedFailure.status);
    const failLocation = spoofedFailure.headers.get("location");
    expect(["/signin?error=failed", `${APP_ORIGIN}/signin?error=failed`]).toContain(failLocation);
    expect(failLocation).not.toContain("evil");
  });

  it("fails closed to /signin when reader allowlist or APP_ORIGIN is missing", async () => {
    delete process.env.ALLOWED_EMAIL;
    delete process.env.ALLOWED_X_USER_ID;
    const noEmailRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123&next=/archive`),
    );
    expect([302, 303, 307]).toContain(noEmailRes.status);
    expect(["/signin", `${APP_ORIGIN}/signin`]).toContain(
      noEmailRes.headers.get("location"),
    );

    process.env.ALLOWED_EMAIL = ALLOWED_EMAIL;
    delete process.env.APP_ORIGIN;
    const noOriginRes = await GET(
      new NextRequest(
        "https://evil-url-host.example/auth/callback?code=pkce-123&next=/archive",
        {
          headers: {
            host: "evil-header.example",
            "x-forwarded-host": "evil-xfh.example",
          },
        },
      ),
    );
    expect([302, 303, 307]).toContain(noOriginRes.status);
    expect(noOriginRes.headers.get("location")).toBe("/signin");
  });
  it("clamps non-ASCII, C1-control, and dot-segment next values to APP_ORIGIN + /archive (S2)", async () => {
    for (const rawNext of [
      "/%E2%9C%93",
      "/\u0085x",
      "/.//evil.com",
      "/..//evil.com",
      "/%2e%2e//evil.com",
      "//caughtup.invalid/archive",
    ]) {
      const url = new URL(`${APP_ORIGIN}/auth/callback`);
      url.searchParams.set("code", "pkce-123");
      url.searchParams.set("next", rawNext);

      const res = await GET(new NextRequest(url));
      expect([302, 303, 307]).toContain(res.status);
      expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
      expect(mockSignOut).not.toHaveBeenCalled();
    }
  });

  it("marks success and failure responses no-store so a CDN never caches a session cookie (S1)", async () => {
    const ok = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123&next=/archive`),
    );
    const fail = await GET(new NextRequest(`${APP_ORIGIN}/auth/callback`));

    for (const res of [ok, fail]) {
      expect(res.headers.get("cache-control") ?? "").toContain("no-store");
      expect(res.headers.get("cache-control") ?? "").toContain("private");
      expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
    }
  });
});

describe("GET /auth/callback Google sign-in & error mapping (spec B, AT-G1, AT-G2, AT-G4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

    mockExchangeCodeForSession.mockResolvedValue({
      data: { session: {} },
      error: null,
    });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          app_metadata: {
            provider: "google",
            providers: ["email", "google"],
          },
          identities: [
            {
              provider: "google",
              id: "google-sub-123",
              identity_data: { email: ALLOWED_EMAIL, email_verified: true },
            },
          ],
        },
      },
      error: null,
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exchanges code for an allowlisted Google-shaped user and redirects 307 to APP_ORIGIN/archive without calling signOut (AT-G1)", async () => {
    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-pkce-123`),
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith("google-pkce-123");
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
  });

  it("maps error_code=signup_disabled to 307 /signin?error=not_allowed without calling exchangeCodeForSession or setting session cookies (AT-G2)", async () => {
    const res = await GET(
      new NextRequest(
        `${APP_ORIGIN}/auth/callback?error=access_denied&error_code=signup_disabled&error_description=Signups+not+allowed+for+this+instance`,
      ),
    );

    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=not_allowed`,
    );
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("location")).not.toContain("signup_disabled");
    expect(res.headers.get("location")).not.toContain("access_denied");
    expect(res.headers.get("location")).not.toContain("Signups");
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
  });

  it("maps other OAuth error / error_code params to 307 /signin?error=failed without calling exchangeCodeForSession or echoing raw values (spec B.2)", async () => {
    const errorQueries: readonly string[] = [
      "?error=access_denied&error_description=User+cancelled",
      "?error=server_error&error_code=unexpected_failure&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E",
      "?error_code=bad_oauth_state",
      "?error=access_denied&code=should-not-be-exchanged",
    ];

    for (const query of errorQueries) {
      mockExchangeCodeForSession.mockClear();
      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback${query}`),
      );

      expect(mockExchangeCodeForSession, query).not.toHaveBeenCalled();
      expect(res.status, query).toBe(307);
      expect(res.headers.get("location"), query).toBe(
        `${APP_ORIGIN}/signin?error=failed`,
      );
      expect(res.headers.get("set-cookie"), query).toBeNull();
      expect(res.headers.get("cache-control") ?? "", query).toContain(
        "no-store",
      );
      expect(res.headers.get("x-robots-tag") ?? "", query).toContain("noindex");
    }
  });

  it("signs out a non-allowlisted Google user (other@example.com) after exchange and redirects 307 to /signin?error=not_allowed (AT-G2)", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: "22222222-2222-4222-8222-222222222222",
          email: "other@example.com",
          app_metadata: { provider: "google", providers: ["google"] },
          identities: [{ provider: "google", id: "google-other-456" }],
        },
      },
      error: null,
    });

    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-other-code`),
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith(
      "google-other-code",
    );
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=not_allowed`,
    );
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
  });

  it("redirects 307 to /signin?error=failed with no session cookie when exchangeCodeForSession or getUser fails (AT-G4, spec B.3)", async () => {
    for (const errMsg of [
      "missing PKCE code verifier",
      "code already used",
      "invalid grant",
    ]) {
      mockExchangeCodeForSession.mockResolvedValueOnce({
        data: { session: null },
        error: new Error(errMsg),
      });
      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback?code=tampered-code`),
      );

      expect(res.status, errMsg).toBe(307);
      expect(res.headers.get("location"), errMsg).toBe(
        `${APP_ORIGIN}/signin?error=failed`,
      );
      expect(res.headers.get("set-cookie"), errMsg).toBeNull();
      expect(res.headers.get("cache-control") ?? "", errMsg).toContain(
        "no-store",
      );
    }

    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: new Error("invalid jwt"),
    });
    const getUserErrRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123`),
    );
    expect(getUserErrRes.status).toBe(307);
    expect(getUserErrRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=failed`,
    );
  });

  it("keeps bare /signin redirect for missing code (no error params) and misconfig, ignoring spoofed headers on error redirects (spec B.3)", async () => {
    const missingCodeRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback`),
    );
    expect(missingCodeRes.status).toBe(307);
    expect(missingCodeRes.headers.get("location")).toBe(`${APP_ORIGIN}/signin`);

    const spoofedErrorRes = await GET(
      new NextRequest(
        "https://evil.example/auth/callback?error=access_denied&error_code=signup_disabled",
        {
          headers: {
            host: "evil.example",
            "x-forwarded-host": "evil.example",
            origin: "https://evil.example",
          },
        },
      ),
    );
    expect(spoofedErrorRes.status).toBe(307);
    expect(spoofedErrorRes.headers.get("location")).toBe(
      `${APP_ORIGIN}/signin?error=not_allowed`,
    );
    expect(spoofedErrorRes.headers.get("location")).not.toContain("evil");

    vi.stubEnv("APP_ORIGIN", "");
    const misconfigRes = await GET(
      new NextRequest(
        "https://evil.example/auth/callback?error=access_denied&error_code=signup_disabled",
      ),
    );
    expect(misconfigRes.status).toBe(307);
    expect(misconfigRes.headers.get("location")).toBe("/signin");
  });
});

describe("GET /auth/callback leaves no session cookie on any failure after a successful exchange (fix round 1, F1)", () => {
  const OTHER_USER = {
    id: "33333333-3333-4333-8333-333333333333",
    email: "other@example.com",
    app_metadata: { provider: "google", providers: ["google"] },
    identities: [{ provider: "google", id: "google-other-789" }],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

    mockExchangeCodeForSession.mockResolvedValue({
      data: { session: {} },
      error: null,
    });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          identities: [
            { provider: "email", identity_data: { email: ALLOWED_EMAIL } },
          ],
        },
      },
      error: null,
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function expectCleanRedirect(res: Response, location: string, label?: string) {
    expect(res.status, label).toBe(307);
    expect(res.headers.get("location"), label).toBe(location);
    expect(res.headers.get("cache-control") ?? "", label).toContain("no-store");
    expect(res.headers.get("x-robots-tag") ?? "", label).toContain("noindex");
  }

  it("signs out once and redirects 307 /signin?error=failed when getUser() rejects after the exchange", async () => {
    mockGetUser.mockRejectedValueOnce(new Error("network down"));

    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123`),
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith("pkce-123");
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockSignOut.mock.calls[0]).toEqual([]);
    expectCleanRedirect(res, `${APP_ORIGIN}/signin?error=failed`);
  });

  it("falls back to signOut({ scope: 'local' }) when the global signOut returns an error (5xx, 429, network) for a non-allowlisted user", async () => {
    for (const signOutError of [
      Object.assign(new Error("upstream 503"), { status: 503 }),
      Object.assign(new Error("rate limited"), { status: 429 }),
      new Error("fetch failed"),
    ]) {
      mockSignOut.mockClear();
      mockGetUser.mockResolvedValueOnce({ data: { user: OTHER_USER }, error: null });
      mockSignOut.mockResolvedValueOnce({ error: signOutError });

      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-other-code`),
      );

      const label = signOutError.message;
      expect(mockSignOut, label).toHaveBeenCalledTimes(2);
      expect(mockSignOut.mock.calls[0], label).toEqual([]);
      expect(mockSignOut, label).toHaveBeenNthCalledWith(2, { scope: "local" });
      expectCleanRedirect(res, `${APP_ORIGIN}/signin?error=not_allowed`, label);
    }
  });

  it("falls back to the local signOut when the global signOut errors on the null-user path", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: new Error("invalid jwt"),
    });
    mockSignOut.mockResolvedValueOnce({ error: new Error("upstream 500") });

    const res = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123`),
    );

    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: "local" });
    expectCleanRedirect(res, `${APP_ORIGIN}/signin?error=failed`);
  });

  it("falls back to the local signOut and still answers a clean 307 (never a 500) when signOut throws", async () => {
    // Non-allowlisted user, global signOut throws.
    mockGetUser.mockResolvedValueOnce({ data: { user: OTHER_USER }, error: null });
    mockSignOut.mockRejectedValueOnce(new Error("socket hang up"));
    const notAllowedRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-other-code`),
    );
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(mockSignOut.mock.calls[0]).toEqual([]);
    expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: "local" });
    expectCleanRedirect(notAllowedRes, `${APP_ORIGIN}/signin?error=not_allowed`);

    // Both the global and the local signOut throw: still a clean 307.
    mockSignOut.mockClear();
    mockGetUser.mockResolvedValueOnce({ data: { user: OTHER_USER }, error: null });
    mockSignOut
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockRejectedValueOnce(new Error("subscriber threw"));
    const bothThrowRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-other-code`),
    );
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: "local" });
    expectCleanRedirect(bothThrowRes, `${APP_ORIGIN}/signin?error=not_allowed`);

    // getUser rejects (catch path) and the global signOut throws.
    mockSignOut.mockClear();
    mockGetUser.mockRejectedValueOnce(new Error("network down"));
    mockSignOut.mockRejectedValueOnce(new Error("socket hang up"));
    const catchRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123`),
    );
    expect(mockSignOut).toHaveBeenCalledTimes(2);
    expect(mockSignOut).toHaveBeenNthCalledWith(2, { scope: "local" });
    expectCleanRedirect(catchRes, `${APP_ORIGIN}/signin?error=failed`);
  });

  it("does not sign out when the exchange itself fails or throws, and calls signOut exactly once when it succeeds", async () => {
    mockExchangeCodeForSession.mockRejectedValueOnce(new Error("network down"));
    const throwRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123`),
    );
    expect(mockSignOut).not.toHaveBeenCalled();
    expectCleanRedirect(throwRes, `${APP_ORIGIN}/signin?error=failed`);

    mockGetUser.mockResolvedValueOnce({ data: { user: OTHER_USER }, error: null });
    const notAllowedRes = await GET(
      new NextRequest(`${APP_ORIGIN}/auth/callback?code=google-other-code`),
    );
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockSignOut.mock.calls[0]).toEqual([]);
    expectCleanRedirect(notAllowedRes, `${APP_ORIGIN}/signin?error=not_allowed`);
  });
});

describe("GET /auth/callback PKCE verifier cookie cleanup (AT-C3, spec C)", () => {
  const STORAGE_KEY = "sb-example-auth-token";
  const STORAGE_CHUNK = `${STORAGE_KEY}.0`;
  const FIXED_VERIFIER = `${STORAGE_KEY}-code-verifier`;
  const FLOW_VERIFIER = `${STORAGE_KEY}-flow-AbCd1234_xy-90-code-verifier`;
  const FLOWS_VERIFIER = `${STORAGE_KEY}-flows-code-verifier`;
  const ALL_VERIFIERS: readonly string[] = [
    FIXED_VERIFIER,
    FLOW_VERIFIER,
    FLOWS_VERIFIER,
  ];
  const OTHER_USER = {
    id: "33333333-3333-4333-8333-333333333333",
    email: "other@example.com",
    app_metadata: { provider: "google", providers: ["google"] },
    identities: [{ provider: "google", id: "google-other-789" }],
  };

  function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function requestWithVerifiers(query: string): NextRequest {
    const cookieHeader = [
      `${STORAGE_KEY}=session-placeholder`,
      `${STORAGE_CHUNK}=session-chunk-placeholder`,
      `${FIXED_VERIFIER}=fixed-verifier-val`,
      `${FLOW_VERIFIER}=flow-verifier-val`,
      `${FLOWS_VERIFIER}=flows-verifier-val`,
    ].join("; ");
    return new NextRequest(`${APP_ORIGIN}/auth/callback${query}`, {
      headers: { cookie: cookieHeader },
    });
  }

  function expectAllVerifiersExpired(
    res: Response,
    label: string,
    refusedAfterExchange = false,
  ) {
    const setCookies = res.headers.getSetCookie();
    for (const name of ALL_VERIFIERS) {
      const matching = setCookies.filter((h) => h.startsWith(`${name}=`));
      expect(matching, `${label} ${name}`).toHaveLength(1);
      const header = matching[0]!;
      expect(header, `${label} ${name}`).toMatch(
        new RegExp(`^${escapeRegExp(name)}=;`),
      );
      expect(header, `${label} ${name}`).toMatch(/;\s*Max-Age=0(?:;|$)/i);
      expect(header, `${label} ${name}`).toMatch(/;\s*Path=\/(?:;|$)/i);
      expect(header, `${label} ${name}`).toMatch(/;\s*HttpOnly(?:;|$)/i);
      expect(header, `${label} ${name}`).toMatch(/;\s*SameSite=lax(?:;|$)/i);
      expect(header, `${label} ${name}`).toMatch(/;\s*Secure(?:;|$)/i);
    }

    for (const sessionName of [STORAGE_KEY, STORAGE_CHUNK]) {
      if (refusedAfterExchange) {
        const matching = setCookies.filter((h) => h.startsWith(`${sessionName}=`));
        expect(matching, `${label} ${sessionName}`).toHaveLength(1);
        expect(matching[0], `${label} ${sessionName}`).toMatch(
          new RegExp(`^${escapeRegExp(sessionName)}=;`),
        );
        expect(matching[0], `${label} ${sessionName}`).toMatch(/;\s*Max-Age=0(?:;|$)/i);
        expect(matching[0], `${label} ${sessionName}`).toMatch(
          /;\s*Expires=Thu, 01 Jan 1970 00:00:00 GMT(?:;|$)/i,
        );
        continue;
      }
      const expiredSession = setCookies.some(
        (h) =>
          h.startsWith(`${sessionName}=`) && /;\s*Max-Age=0(?:;|$)/i.test(h),
      );
      expect(expiredSession, `${label} ${sessionName} must not be expired`).toBe(
        false,
      );
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockCookieMap.clear();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

    mockExchangeCodeForSession.mockImplementation(async () => {
      mockCookieStore.set(STORAGE_KEY, "new-session-placeholder", {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        maxAge: 34560000,
      });
      return { data: { session: {} }, error: null };
    });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          identities: [
            { provider: "email", identity_data: { email: ALLOWED_EMAIL } },
          ],
        },
      },
      error: null,
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    mockCookieMap.clear();
    vi.unstubAllEnvs();
  });

  it("expires all three request verifier cookies on every failure exit path in spec C.1, and the session cookie only on a refusal after the exchange (AT-C3, SX1)", async () => {
    const failureCases: ReadonlyArray<{
      label: string;
      query: string;
      expectedLocation: string;
      refusedAfterExchange?: boolean;
      setup?: () => void;
    }> = [
      {
        label: "misconfig: blank ALLOWED_EMAIL",
        query: "?code=pkce-123",
        expectedLocation: `${APP_ORIGIN}/signin`,
        setup: () => {
          vi.stubEnv("ALLOWED_EMAIL", "");
          vi.stubEnv("ALLOWED_X_USER_ID", "");
        },
      },
      {
        label: "misconfig: blank APP_ORIGIN",
        query: "?code=pkce-123",
        expectedLocation: "/signin",
        setup: () => {
          vi.stubEnv("APP_ORIGIN", "");
        },
      },
      {
        label: "OAuth error_code=signup_disabled",
        query: "?error=access_denied&error_code=signup_disabled",
        expectedLocation: `${APP_ORIGIN}/signin?error=not_allowed`,
      },
      {
        label: "OAuth error=access_denied",
        query: "?error=access_denied",
        expectedLocation: `${APP_ORIGIN}/signin?error=failed`,
      },
      {
        label: "missing code (no error params)",
        query: "",
        expectedLocation: `${APP_ORIGIN}/signin`,
      },
      {
        label: "exchangeCodeForSession error",
        query: "?code=expired-code",
        expectedLocation: `${APP_ORIGIN}/signin?error=failed`,
        setup: () => {
          mockExchangeCodeForSession.mockResolvedValueOnce({
            data: { session: null },
            error: new Error("invalid grant"),
          });
        },
      },
      {
        label: "null user after exchange",
        query: "?code=pkce-123",
        expectedLocation: `${APP_ORIGIN}/signin?error=failed`,
        refusedAfterExchange: true,
        setup: () => {
          mockGetUser.mockResolvedValueOnce({
            data: { user: null },
            error: new Error("invalid jwt"),
          });
        },
      },
      {
        label: "non-allowlisted user",
        query: "?code=google-other-code",
        expectedLocation: `${APP_ORIGIN}/signin?error=not_allowed`,
        refusedAfterExchange: true,
        setup: () => {
          mockGetUser.mockResolvedValueOnce({
            data: { user: OTHER_USER },
            error: null,
          });
        },
      },
      {
        label: "thrown error during exchange",
        query: "?code=pkce-123",
        expectedLocation: `${APP_ORIGIN}/signin?error=failed`,
        setup: () => {
          mockExchangeCodeForSession.mockRejectedValueOnce(
            new Error("network down"),
          );
        },
      },
      {
        label: "thrown error during getUser after exchange",
        query: "?code=pkce-123",
        expectedLocation: `${APP_ORIGIN}/signin?error=failed`,
        refusedAfterExchange: true,
        setup: () => {
          mockGetUser.mockRejectedValueOnce(new Error("network down"));
        },
      },
    ];

    for (const testCase of failureCases) {
      vi.clearAllMocks();
      mockCookieMap.clear();
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
      vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
      testCase.setup?.();

      const res = await GET(requestWithVerifiers(testCase.query));

      expect(res.status, testCase.label).toBe(307);
      expect(res.headers.get("location"), testCase.label).toBe(
        testCase.expectedLocation,
      );
      expectAllVerifiersExpired(
        res,
        testCase.label,
        testCase.refusedAfterExchange,
      );
    }
  });

  it("expires all three request verifier cookies on success while preserving the Max-Age=34560000 session cookie write and never expiring session cookies (AT-C3, spec C.2)", async () => {
    const res = await GET(requestWithVerifiers("?code=pkce-123&next=/archive"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(mockSignOut).not.toHaveBeenCalled();

    expectAllVerifiersExpired(res, "success");

    const sessionEntry = mockCookieMap.get(STORAGE_KEY);
    expect(sessionEntry).toBeDefined();
    expect(sessionEntry?.options).toMatchObject({
      maxAge: 34560000,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
  });

  it("emits no verifier Set-Cookie when the incoming request has no verifier cookies (AT-C3)", async () => {
    const nonVerifierHeader = `${STORAGE_KEY}=session-placeholder; ${STORAGE_CHUNK}=chunk-placeholder; theme=dark`;

    const cases: ReadonlyArray<{ label: string; query: string }> = [
      { label: "success", query: "?code=pkce-123" },
      { label: "missing code", query: "" },
      { label: "oauth error", query: "?error=access_denied" },
      {
        label: "signup_disabled",
        query: "?error=access_denied&error_code=signup_disabled",
      },
    ];

    for (const c of cases) {
      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback${c.query}`, {
          headers: { cookie: nonVerifierHeader },
        }),
      );
      const setCookies = res.headers.getSetCookie();
      expect(
        setCookies.filter((h) => h.includes("-code-verifier")),
        c.label,
      ).toEqual([]);
      expect(setCookies, c.label).toEqual([]);
    }
  });
});
