import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/auth/callback/route";
import { safeNextPath } from "@/lib/safe-next";

// S2: building the post-sign-in Location can never surface as a 500. If
// safeNextPath throws, or returns something a Location header cannot hold,
// the signed-in user lands on APP_ORIGIN + /archive; a signed-out caller still
// gets /signin.

const { mockSupabase } = vi.hoisted(() => ({
  mockSupabase: {
    auth: {
      exchangeCodeForSession: vi.fn(),
      getUser: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("@/lib/safe-next", () => ({ safeNextPath: vi.fn() }));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "owner@example.com";

function callback(query = "?code=pkce-123&next=/archive") {
  return GET(new NextRequest(`${APP_ORIGIN}/auth/callback${query}`));
}

describe("GET /auth/callback Location construction cannot throw (S2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    mockSupabase.auth.exchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
    mockSupabase.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: ALLOWED_EMAIL,
          identities: [{ provider: "email", identity_data: { email: ALLOWED_EMAIL } }],
        },
      },
      error: null,
    });
    mockSupabase.auth.signOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("falls back to APP_ORIGIN/archive when the next path is not a valid header value", async () => {
    // U+0100 is outside ByteString range, so `new Headers({ Location })` throws.
    vi.mocked(safeNextPath).mockReturnValue("/Ā");
    expect(() => new Headers({ Location: `${APP_ORIGIN}/Ā` })).toThrow();

    const res = await callback();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(mockSupabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("falls back to APP_ORIGIN/archive when safeNextPath itself throws", async () => {
    vi.mocked(safeNextPath).mockImplementation(() => {
      throw new Error("boom");
    });

    const res = await callback();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(mockSupabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("still sends a caller who is not signed in to /signin, never /archive", async () => {
    vi.mocked(safeNextPath).mockImplementation(() => {
      throw new Error("boom");
    });
    mockSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: null },
      error: new Error("no session"),
    });

    const res = await callback();
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=failed`);
    expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1);
    expect(safeNextPath).not.toHaveBeenCalled();
  });

  it("expires every request PKCE verifier cookie even when Location construction falls back to APP_ORIGIN/archive (AT-C3)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const storageKey = "sb-example-auth-token";
    const verifiers = [
      `${storageKey}-code-verifier`,
      `${storageKey}-flow-AbCd1234_xy-90-code-verifier`,
      `${storageKey}-flows-code-verifier`,
    ] as const;
    const cookieHeader = [
      `${storageKey}=session-placeholder`,
      ...verifiers.map((name, i) => `${name}=verifier-${i}`),
    ].join("; ");

    for (const setup of [
      () => vi.mocked(safeNextPath).mockReturnValue("/Ā"),
      () =>
        vi.mocked(safeNextPath).mockImplementation(() => {
          throw new Error("boom");
        }),
    ]) {
      setup();
      const res = await GET(
        new NextRequest(`${APP_ORIGIN}/auth/callback?code=pkce-123&next=/archive`, {
          headers: { cookie: cookieHeader },
        }),
      );

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
      const setCookies = res.headers.getSetCookie();
      for (const name of verifiers) {
        const header = setCookies.find((h) => h.startsWith(`${name}=`));
        expect(header, name).toBeDefined();
        expect(header!, name).toMatch(/^[^=]+=/);
        expect(header!, name).toContain(`${name}=;`);
        expect(header!, name).toMatch(/;\s*Max-Age=0(?:;|$)/i);
        expect(header!, name).toMatch(/;\s*Path=\/(?:;|$)/i);
        expect(header!, name).toMatch(/;\s*HttpOnly(?:;|$)/i);
        expect(header!, name).toMatch(/;\s*SameSite=lax(?:;|$)/i);
        expect(header!, name).toMatch(/;\s*Secure(?:;|$)/i);
      }
      expect(setCookies.some((h) => h.startsWith(`${storageKey}=`))).toBe(false);
    }
  });
});
