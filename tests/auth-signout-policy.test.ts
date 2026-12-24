import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import { MutableRequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { withSecurityHeaders } from "@/lib/http";
import { TEST_APP_ORIGIN } from "./publish-fixtures";

const { createClientMock, cookiesMock, holder } = vi.hoisted(() => {
  const state: { store: unknown } = { store: null };
  return { createClientMock: vi.fn(), cookiesMock: vi.fn(async () => state.store), holder: state };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/headers", () => ({ cookies: cookiesMock }));

const EMAIL = "owner@example.com";

/**
 * The Origin header value a browser sends, per the Fetch standard's "append a
 * request `Origin` header" steps, for a request whose response tainting is
 * "basic" (a same-origin form submission).
 */
function originHeaderFor(request: { method: string; mode: string; origin: string; url: string; referrerPolicy: string }): string | null {
  let serialized: string | null = request.origin;
  if (request.mode === "cors" || request.mode === "websocket") return serialized;
  if (request.method === "GET" || request.method === "HEAD") return null;
  const target = new URL(request.url);
  const origin = new URL(request.origin);
  switch (request.referrerPolicy) {
    case "no-referrer":
      serialized = "null";
      break;
    case "no-referrer-when-downgrade":
    case "strict-origin":
    case "strict-origin-when-cross-origin":
      if (origin.protocol === "https:" && target.protocol !== "https:") serialized = "null";
      break;
    case "same-origin":
      if (origin.origin !== target.origin) serialized = "null";
      break;
    default:
      break;
  }
  return serialized;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  vi.stubEnv("ALLOWED_EMAIL", EMAIL);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("sign-out under the app's Referrer-Policy", () => {
  it("SO14 the Origin a browser sends for the same-origin Sign out form under the real Referrer-Policy is accepted by the real route", async () => {
    const policy = withSecurityHeaders(new Response(null)).headers.get("referrer-policy");
    expect(policy).toBe("no-referrer");
    const origin = originHeaderFor({ method: "POST", mode: "navigate", origin: TEST_APP_ORIGIN, url: `${TEST_APP_ORIGIN}/auth/signout`, referrerPolicy: policy! });
    expect(origin).toBe("null");

    const getUser = vi.fn(async () => ({ data: { user: { id: "reader-id", email: EMAIL } }, error: null }));
    const signOut = vi.fn().mockResolvedValue({ error: null });
    createClientMock.mockResolvedValue({ auth: { getUser, signOut }, from: vi.fn() });
    holder.store = MutableRequestCookiesAdapter.wrap(new RequestCookies(new Headers()));

    const headers = { Origin: origin!, "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
    const request = new Request(`${TEST_APP_ORIGIN}/auth/signout`, { method: "POST", headers });
    expect([...request.headers]).toEqual(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]).sort());

    const { POST } = await import("@/app/auth/signout/route");
    const res = await POST(request);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${TEST_APP_ORIGIN}/signin`);
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
  });
});
