import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
import * as route from "@/app/api/votes/route";
import * as auth from "@/lib/auth/require-matt-api";
import { checkVoteRateLimit, resetVoteRateLimitForTests } from "@/lib/publish/rate-limit";
import { VOTE_BODY_MAX_BYTES } from "@/lib/taste/vote-input";
import { API_CSP } from "@/lib/csp";
import { SECURITY_HEADERS } from "@/lib/security-headers";
import { createThrowingBodyStream, TEST_APP_ORIGIN } from "./publish-fixtures";

const EMAIL = "owner@example.com";
const USER = "11111111-1111-4111-8111-111111111111";
const ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const OTHER = "22222222-2222-4222-8222-222222222222";
const IP = { "x-real-ip": "192.0.2.51" };
function setup(options: { user?: { id: string; email: string } | null; count?: number; error?: unknown; throws?: boolean } = {}) {
  const filters: Array<[string, unknown]> = [];
  const getUser = vi.fn(async () => ({ data: { user: options.user === undefined ? { id: USER, email: EMAIL } : options.user }, error: null }));
  const getSession = vi.fn(async () => ({ data: { session: { user: { id: OTHER, email: EMAIL } } }, error: null }));
  const builder = {
    delete: vi.fn(() => builder),
    eq: vi.fn((key: string, value: unknown) => { filters.push([key, value]); return builder; }),
    then(resolve: (result: { count: number; error: unknown }) => unknown, reject: (error: unknown) => unknown) {
      return (options.throws ? Promise.reject(new Error(`private DB error ${OTHER}`)) : Promise.resolve({ count: options.count ?? 1, error: options.error ?? null })).then(resolve, reject);
    },
  };
  const from = vi.fn(() => builder);
  createClientMock.mockResolvedValue({ auth: { getUser, getSession }, from });
  return { from, filters, builder, getUser, getSession };
}
function request(body: string | ReadableStream<Uint8Array> = JSON.stringify({ id: ID }), origin: string | null = TEST_APP_ORIGIN, headers: Record<string, string> = {}, suffix = "") {
  return new Request(`${TEST_APP_ORIGIN}/api/votes${suffix}`, { method: "DELETE", headers: { ...IP, "Content-Type": "application/json", ...(origin === null ? {} : { Origin: origin }), ...headers }, body, duplex: "half" } as RequestInit);
}
function expectHeaders(res: Response) {
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-security-policy")).toBe(API_CSP);
  for (const { key, value } of SECURITY_HEADERS) expect(res.headers.get(key)).toBe(value);
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN); vi.stubEnv("ALLOWED_EMAIL", EMAIL); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("DELETE /api/votes", () => {
  it("VD1 limits before identity or body and shares the POST bucket", async () => {
    resetVoteRateLimitForTests(() => 1000);
    const gate = vi.spyOn(auth, "requireMattApi");
    setup();
    for (let i = 0; i < 60; i++) checkVoteRateLimit(new Headers(IP));
    const body = createThrowingBodyStream();
    const res = await route.DELETE(request(body.stream));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    await expect(res.json()).resolves.toEqual({ error: "rate_limited" });
    expect(gate).not.toHaveBeenCalled();
    expect(createClientMock).not.toHaveBeenCalled();
    expect(body.wasRead()).toBe(false);
    for (const finalMethod of ["POST", "DELETE"] as const) {
      resetVoteRateLimitForTests(() => 1000);
      for (let i = 0; i < 30; i++) {
        expect((await route.POST(new Request(`${TEST_APP_ORIGIN}/api/votes`, { method: "POST", headers: IP }))).status).toBe(403);
        expect((await route.DELETE(request("{}", null))).status).toBe(403);
      }
      expect((await route[finalMethod](new Request(`${TEST_APP_ORIGIN}/api/votes`, { method: finalMethod, headers: IP }))).status).toBe(429);
    }
  });
  it("VD2 rejects missing or bad Origin before reading the body or touching Supabase", async () => {
    for (const origin of [null, "null", "https://evil.example", `${TEST_APP_ORIGIN}/`]) {
      const fake = setup();
      const body = createThrowingBodyStream();
      const res = await route.DELETE(request(body.stream, origin));
      expect(res.status).toBe(403);
      expect(body.wasRead()).toBe(false);
      expect(fake.from).not.toHaveBeenCalled();
      expect(createClientMock).not.toHaveBeenCalled();
    }
  });
  it("VD3 refuses signed-out and non-allowlisted identities before body or DB", async () => {
    for (const [user, status] of [[null, 401], [{ id: OTHER, email: "other@example.com" }, 403]] as const) {
      const fake = setup({ user });
      const body = createThrowingBodyStream();
      expect((await route.DELETE(request(body.stream))).status).toBe(status);
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.getSession).not.toHaveBeenCalled();
      expect(body.wasRead()).toBe(false);
      expect(fake.from).not.toHaveBeenCalled();
    }
  });
  it("VD4 deletes one id with the server user filter and exact count", async () => {
    const fake = setup();
    const res = await route.DELETE(request());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ deleted: 1 });
    expect(fake.from).toHaveBeenCalledExactlyOnceWith("taste_votes");
    expect(fake.builder.delete).toHaveBeenCalledExactlyOnceWith({ count: "exact" });
    expect(fake.filters).toEqual([["id", ID], ["user_id", USER]]);
    expect(fake.getUser.mock.invocationCallOrder[0]).toBeLessThan(fake.from.mock.invocationCallOrder[0]!);
    expectHeaders(res);
  });
  it("VD5 resets only the server user's taps including an empty set", async () => {
    for (const count of [3, 0]) {
      const fake = setup({ count });
      const res = await route.DELETE(request(JSON.stringify({ all: true })));
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ deleted: count });
      expect(fake.from).toHaveBeenCalledExactlyOnceWith("taste_votes");
      expect(fake.builder.delete).toHaveBeenCalledExactlyOnceWith({ count: "exact" });
      expect(fake.filters).toEqual([["user_id", USER]]);
      expectHeaders(res);
    }
  });
  it("VD6 rejects every invalid shape without a DB call", async () => {
    for (const body of [{}, { id: ID, all: true }, { all: false }, { all: "true" }, { all: 1 }, { id: "1" }, { id: "not-a-uuid" }, { id: ID, user_id: OTHER }, [], null, "x"]) {
      const fake = setup();
      const res = await route.DELETE(request(JSON.stringify(body)));
      expect(res.status, JSON.stringify(body)).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: body === null || Array.isArray(body) || typeof body !== "object" ? "invalid_json" : "invalid_body" });
      expect(fake.from).not.toHaveBeenCalled();
    }
  });
  it("VD7 preserves content type, byte cap and malformed JSON refusals", async () => {
    for (const [body, headers, status, error] of [["{}", { "Content-Type": "text/plain" }, 415, "unsupported_media_type"], ["x".repeat(VOTE_BODY_MAX_BYTES + 1), {}, 413, "payload_too_large"], ["{", {}, 400, "invalid_json"]] as const) {
      const fake = setup();
      const res = await route.DELETE(request(body, TEST_APP_ORIGIN, headers));
      expect(res.status).toBe(status);
      await expect(res.json()).resolves.toEqual({ error });
      expect(fake.from).not.toHaveBeenCalled();
    }
  });
  it("VD8 returns the same 404 for foreign or unknown vote ids", async () => {
    for (const id of [ID, OTHER]) {
      const fake = setup({ count: 0 });
      const res = await route.DELETE(request(JSON.stringify({ id })));
      expect(res.status).toBe(404);
      await expect(res.json()).resolves.toEqual({ error: "not_found" });
      expect(fake.filters).toEqual([["id", id], ["user_id", USER]]);
    }
  });
  it("VD9 returns a fixed server error for DB results and throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const options of [{ error: { message: `private DB error ${OTHER}` } }, { throws: true }]) {
      log.mockClear();
      setup(options);
      const res = await route.DELETE(request());
      expect(res.status).toBe(500);
      await expect(res.json()).resolves.toEqual({ error: "server_error" });
      expect(log).toHaveBeenCalledExactlyOnceWith("taste_vote_store_error");
      expectHeaders(res);
    }
  });
  it("VD10 trusts getUser rather than query, header, session or body identities", async () => {
    const fake = setup();
    const res = await route.DELETE(request(JSON.stringify({ id: ID }), TEST_APP_ORIGIN, { "x-user-id": OTHER }, `?user_id=${OTHER}`));
    expect(res.status).toBe(200);
    expect(fake.getUser).toHaveBeenCalledOnce();
    expect(fake.getSession).not.toHaveBeenCalled();
    expect(fake.filters).toEqual([["id", ID], ["user_id", USER]]);
    const rejected = setup();
    expect((await route.DELETE(request(JSON.stringify({ all: true, user_id: OTHER }), TEST_APP_ORIGIN, { "x-user-id": OTHER }, `?user_id=${OTHER}`))).status).toBe(400);
    expect(rejected.from).not.toHaveBeenCalled();
  });
  it("VD11 keeps other methods at 405 and advertises POST and DELETE", async () => {
    const fake = setup();
    for (const method of ["GET", "PUT", "PATCH", "OPTIONS", "HEAD"] as const) {
      const res = await route[method](new Request(`${TEST_APP_ORIGIN}/api/votes`, { method }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST, DELETE");
    }
    expect(fake.from).not.toHaveBeenCalled();
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
