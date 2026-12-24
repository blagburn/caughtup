import { NextRequest } from "next/server";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import {
  appendMutableCookies,
  MutableRequestCookiesAdapter,
} from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/auth/callback/route";

type CookieStore = ReturnType<typeof MutableRequestCookiesAdapter.wrap>;

const { holder, mockSupabase } = vi.hoisted(() => ({
  holder: { store: null as unknown },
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
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => holder.store) }));

const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "allowed@example.com";
const STORAGE_KEY = "sb-abcdefghijklmnopqrst-auth-token";
const SESSION_NAMES = [STORAGE_KEY, `${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`];
const SESSION_OPTIONS = {
  path: "/",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: true,
  maxAge: 34560000,
};

function store(): CookieStore {
  return holder.store as CookieStore;
}

function google(identityData: Record<string, unknown>) {
  return { provider: "google", id: "google-sub-123", identity_data: identityData };
}

function validatedUser(identities: unknown, userMetadata = {}) {
  mockSupabase.auth.getUser.mockResolvedValue({
    data: {
      user: {
        id: "11111111-1111-4111-8111-111111111111",
        email: ALLOWED_EMAIL,
        ...(identities === undefined ? {} : { identities }),
        user_metadata: userMetadata,
      },
    },
    error: null,
  });
}

async function callback() {
  const res = await GET(new NextRequest(
    `${APP_ORIGIN}/auth/callback?code=pkce-123&email_verified=true`,
  ));
  const headers = new Headers(res.headers);
  expect(appendMutableCookies(headers, store())).toBe(true);
  return { res, headers };
}

async function expectRefused() {
  const { res, headers } = await callback();
  expect(mockSupabase.auth.exchangeCodeForSession).toHaveBeenCalledWith("pkce-123");
  expect(mockSupabase.auth.getUser).toHaveBeenCalledTimes(1);
  expect.soft(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect.soft(res.status).toBe(307);
  expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=failed`);
  for (const name of SESSION_NAMES) {
    const matching = headers.getSetCookie().filter((h) => h.startsWith(`${name}=`));
    expect.soft(matching, name).toHaveLength(1);
    expect.soft(matching[0], name).toContain(`${name}=;`);
    expect.soft(matching[0], name).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  }
}

describe("Google identity email verification (signin-wording-cleanup B)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    holder.store = MutableRequestCookiesAdapter.wrap(new RequestCookies(new Headers()));
    mockSupabase.auth.exchangeCodeForSession.mockImplementation(async () => {
      for (const name of SESSION_NAMES) store().set(name, "session-placeholder", SESSION_OPTIONS);
      return {
        data: { session: { user: { identities: [google({ email: ALLOWED_EMAIL, email_verified: true })] } } },
        error: null,
      };
    });
    mockSupabase.auth.signOut.mockImplementation(async () => {
      for (const name of SESSION_NAMES) {
        store().set(name, "", { ...SESSION_OPTIONS, maxAge: 0, expires: new Date(0) });
      }
      return { error: null };
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    holder.store = null;
  });

  it("EV1 accepts a verified Google identity with the allowlisted email", async () => {
    validatedUser([google({ email: ALLOWED_EMAIL, email_verified: true })], { email_verified: false });
    const { res } = await callback();
    expect(mockSupabase.auth.getUser).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(mockSupabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("EV2 clears the session and refuses an unverified Google identity", async () => {
    validatedUser([google({ email: ALLOWED_EMAIL, email_verified: false })]);
    await expectRefused();
  });

  it.each([
    ["missing", {}],
    ["string true", { email_verified: "true" }],
    ["number one", { email_verified: 1 }],
    ["null", { email_verified: null }],
  ])("EV3 refuses email_verified %s", async (_label, claim) => {
    validatedUser([google({ email: ALLOWED_EMAIL, ...claim })]);
    await expectRefused();
  });

  it.each([
    ["foreign", "other@example.com"],
    ["missing", undefined],
    ["null", null],
  ])("EV4 refuses a verified Google identity with %s identity email", async (_label, email) => {
    validatedUser([google({ email, email_verified: true })]);
    await expectRefused();
  });

  it("EV5 keeps magic-link users with only an email identity signed in", async () => {
    validatedUser([{ provider: "email", identity_data: { email: ALLOWED_EMAIL, email_verified: false } }]);
    const { res } = await callback();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(mockSupabase.auth.signOut).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["object", {}],
    ["string", "google"],
    ["number", 1],
  ])("EV6 refuses identities %s", async (_label, identities) => {
    validatedUser(identities);
    await expectRefused();
  });

  it.each([false, true])("EV7 checks every Google identity, unverified first=%s", async (unverifiedFirst) => {
    const identities = [
      google({ email: ALLOWED_EMAIL, email_verified: true }),
      google({ email: ALLOWED_EMAIL, email_verified: false }),
    ];
    validatedUser(unverifiedFirst ? identities.reverse() : identities);
    await expectRefused();
  });

  it("EV8 refuses an unverified identity even when user_metadata says verified", async () => {
    validatedUser([google({ email: ALLOWED_EMAIL, email_verified: false })], { email_verified: true });
    await expectRefused();
  });

  const verified = google({ email: ALLOWED_EMAIL, email_verified: true });
  it.each([
    ["null", [null]],
    ["empty object", [{}]],
    ["array provider", [{ provider: ["google"], identity_data: { email: ALLOWED_EMAIL, email_verified: false } }]],
    ["empty provider", [{ provider: "", identity_data: { email: ALLOWED_EMAIL, email_verified: false } }]],
    ["number provider", [{ provider: 1 }]],
    ["string entry", ["google"]],
    ["array entry", [[verified]]],
    ["null after a verified Google identity", [verified, null]],
    ["empty object after an email identity", [{ provider: "email", identity_data: { email: ALLOWED_EMAIL } }, {}]],
  ])("EV9 refuses a malformed identities entry: %s", async (_label, identities) => {
    validatedUser(identities);
    await expectRefused();
  });
});
