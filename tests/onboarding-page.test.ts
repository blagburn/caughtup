import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_APP_ORIGIN } from "./publish-fixtures";

vi.mock("server-only", () => ({}));

const { createClientMock, redirectMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  redirectMock: vi.fn((location: string): never => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { location });
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

const EMAIL = "owner@example.com";

function setup(email: string | null = EMAIL) {
  let verified = false;
  const getUser = vi.fn(async () => {
    verified = true;
    return {
      data: {
        user: email === null ? null : { id: "user-id", email, app_metadata: { provider: "google" } },
      },
      error: null,
    };
  });
  const readerConfigBuilder = {
    select: () => readerConfigBuilder,
    eq: () => readerConfigBuilder,
    maybeSingle: () =>
      Promise.resolve({
        data: {
          id: "default",
          sections: [
            { id: "front", label: "Front Page", enabled: true, xHandles: [], storyCap: 5 },
            { id: "ai", label: "AI & Tech", enabled: true, xHandles: [], storyCap: 4 },
            { id: "baseball", label: "Baseball", enabled: true, xHandles: [], storyCap: 4 },
            { id: "faith", label: "Faith", enabled: true, xHandles: [], storyCap: 4 },
            { id: "markets", label: "Markets", enabled: true, xHandles: [], storyCap: 4 },
            { id: "people", label: "Your People", enabled: true, xHandles: [], storyCap: 4 },
          ],
          never_miss_handles: [],
          schedule_slots: ["morning", "evening"],
          timezone: "America/Chicago",
          style_mode: "auto",
          reading_theme: "system",
          muted_topics: [],
          editors_note: "",
        },
        error: null,
      }),
  };
  const from = vi.fn((table: string) => {
    expect(verified).toBe(true);
    expect(table).toBe("reader_config");
    return readerConfigBuilder;
  });
  createClientMock.mockResolvedValue({
    auth: { getUser, getSession: vi.fn(() => { throw new Error("Use getUser"); }) },
    from,
  });
  return { getUser, from };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  vi.stubEnv("ALLOWED_EMAIL", EMAIL);
});
afterEach(() => vi.unstubAllEnvs());

describe("onboarding page", () => {
  it("OP1 requires owner auth before reader_config read", async () => {
    const { default: OnboardingPage } = await import("@/app/onboarding/page");
    setup(null);
    await expect(OnboardingPage()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
  });

  it("OP2 renders personalize title", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: OnboardingPage } = await import("@/app/onboarding/page");
    setup();
    const html = renderToStaticMarkup(await OnboardingPage());
    expect(html).toContain("Personalize your edition");
    expect(html).toContain("Fill starter examples");
  });

  it("OP3 does not redirect signed-in owners who already have reader config", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: OnboardingPage } = await import("@/app/onboarding/page");
    setup(EMAIL);
    const html = renderToStaticMarkup(await OnboardingPage());
    expect(redirectMock).not.toHaveBeenCalled();
    expect(html).toContain("Personalize your edition");
  });
});