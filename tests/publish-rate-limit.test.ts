import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET, POST, PUT } from "@/app/api/editions/route";
import { API_CSP } from "@/lib/csp";
import {
  checkPublishRateLimit,
  clientKey,
  MAX_TRACKED_KEYS,
  PUBLISH_RATE_LIMIT,
  PUBLISH_RATE_WINDOW_MS,
  resetPublishRateLimitForTests,
  trackedPublishRateLimitKeysForTests,
} from "@/lib/publish/rate-limit";
import { setEditionStoreForTests } from "@/lib/publish/store";
import { FakeEditionStore } from "./fake-edition-store";
import { buildValidEdition, TEST_APP_ORIGIN, TEST_PUBLISH_TOKEN } from "./publish-fixtures";

const URL_TARGET = `${TEST_APP_ORIGIN}/api/editions`;
const BODY = JSON.stringify(buildValidEdition());

function post(ip: Record<string, string>, auth = `Bearer ${TEST_PUBLISH_TOKEN}`): Request {
  return new NextRequest(URL_TARGET, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json", ...ip },
    body: BODY,
  });
}

function headersOf(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe("POST /api/editions rate limit (specs/publish-rate-limit.md)", () => {
  let store: FakeEditionStore;
  let clock = 1_000_000;

  beforeEach(() => {
    clock = 1_000_000;
    resetPublishRateLimitForTests(() => clock);
    store = new FakeEditionStore();
    setEditionStoreForTests(store);
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    setEditionStoreForTests(null);
    resetPublishRateLimitForTests();
    vi.unstubAllEnvs();
  });

  it("exposes the locked limits", () => {
    expect(PUBLISH_RATE_LIMIT).toBe(10);
    expect(PUBLISH_RATE_WINDOW_MS).toBe(60_000);
    expect(MAX_TRACKED_KEYS).toBe(5_000);
  });

  it("AT-RL1: 10 requests pass, the 11th answers 429 rate_limited with Retry-After and no-store", async () => {
    const ip = { "x-real-ip": "203.0.113.7" };
    const statuses: number[] = [];
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) {
      statuses.push((await POST(post(ip))).status);
      clock += 1_000;
    }
    expect(statuses[0]).toBe(201);
    expect(statuses.slice(1).every((s) => s === 200)).toBe(true);

    const limited = await POST(post(ip));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "rate_limited" });
    const retryAfter = Number(limited.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBe(50); // window started 10 s ago
    expect(limited.headers.get("cache-control") ?? "").toContain("no-store");
    expect(limited.headers.get("content-security-policy")).toBe(API_CSP);
    expect(limited.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
  });

  it("Retry-After is at least 1 even in the last millisecond of the window", () => {
    const h = headersOf({ "x-real-ip": "198.51.100.1" });
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) checkPublishRateLimit(h);
    clock += PUBLISH_RATE_WINDOW_MS - 1;
    expect(checkPublishRateLimit(h)).toEqual({ limited: true, retryAfterSeconds: 1 });
  });

  it("AT-RL2: the limit runs before auth and never touches the body or the store", async () => {
    const ip = { "x-real-ip": "203.0.113.8" };
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) {
      expect((await POST(post(ip, "Bearer wrong"))).status).toBe(401);
    }
    const findsBefore = store.findCalls;
    const req = post(ip);
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(req.bodyUsed).toBe(false);
    expect(store.findCalls).toBe(findsBefore);
    expect(store.insertCalls).toHaveLength(0);
  });

  it("AT-RL3: buckets are per client; x-real-ip wins; first x-forwarded-for entry is used", async () => {
    const a = { "x-real-ip": "203.0.113.9" };
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) await POST(post(a));
    expect((await POST(post(a))).status).toBe(429);
    expect((await POST(post({ "x-real-ip": "203.0.113.10" }))).status).not.toBe(429);

    expect(clientKey(headersOf({ "x-real-ip": " 1.1.1.1 ", "x-forwarded-for": "2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientKey(headersOf({ "x-forwarded-for": " 3.3.3.3 , 4.4.4.4" }))).toBe("3.3.3.3");
    expect(clientKey(headersOf({}))).toBe("unknown");
    expect(clientKey(headersOf({ "x-real-ip": "   " }))).toBe("unknown");
    expect(clientKey(headersOf({ "x-real-ip": "x".repeat(500) }))).toHaveLength(64);

    // A spoofed XFF does not escape the x-real-ip bucket.
    expect((await POST(post({ ...a, "x-forwarded-for": "9.9.9.9" }))).status).toBe(429);
  });

  it("AT-RL4: the same client is allowed again once the window has passed", async () => {
    const ip = { "x-real-ip": "203.0.113.11" };
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) await POST(post(ip));
    expect((await POST(post(ip))).status).toBe(429);
    clock += PUBLISH_RATE_WINDOW_MS - 1;
    expect((await POST(post(ip))).status).toBe(429);
    clock += 1;
    expect((await POST(post(ip))).status).toBe(200);
  });

  it("AT-RL5: the bucket map never grows past MAX_TRACKED_KEYS", () => {
    for (let i = 0; i < MAX_TRACKED_KEYS + 250; i++) {
      checkPublishRateLimit(headersOf({ "x-real-ip": `10.0.${Math.floor(i / 256)}.${i % 256}` }));
      expect(trackedPublishRateLimitKeysForTests()).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
    }
    expect(trackedPublishRateLimitKeysForTests()).toBe(MAX_TRACKED_KEYS);

    // Expired buckets are dropped first when the map is full.
    clock += PUBLISH_RATE_WINDOW_MS;
    checkPublishRateLimit(headersOf({ "x-real-ip": "192.0.2.99" }));
    expect(trackedPublishRateLimitKeysForTests()).toBe(1);
  });

  it("AT-RL6: other methods answer 405 and do not use the budget", async () => {
    const ip = { "x-real-ip": "203.0.113.12" };
    for (let i = 0; i < 20; i++) {
      expect((await GET()).status).toBe(405);
      expect((await PUT()).status).toBe(405);
    }
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) {
      expect((await POST(post(ip))).status).not.toBe(429);
    }
    expect((await POST(post(ip))).status).toBe(429);
  });
});
