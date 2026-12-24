import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Gate S3: resolving the publisher store (the postgres pool constructor) runs
 * inside the route's try/catch, so a throw there is the fixed 500
 * server_error with the API security headers and nothing request- or
 * secret-derived in the body or the logs.
 */

const { storeInitError } = vi.hoisted(() => ({
  storeInitError: { message: "" },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/publisher", () => ({
  getPublisherStore: vi.fn(() => {
    throw new Error(storeInitError.message);
  }),
}));

import { POST } from "@/app/api/editions/route";
import { API_CSP } from "@/lib/csp";
import { getPublisherStore } from "@/lib/db/publisher";
import { setEditionStoreForTests } from "@/lib/publish/store";
import { buildValidEdition, TEST_APP_ORIGIN, TEST_PUBLISH_TOKEN } from "./publish-fixtures";

describe("/api/editions store initialization failure (gate S3)", () => {
  beforeEach(() => {
    setEditionStoreForTests(null);
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("returns the fixed 500 server_error with security headers when the pool constructor throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const dbCanary = "pool-ctor-secret-canary-never-log";
    storeInitError.message = `cannot connect ${dbCanary} auth=${TEST_PUBLISH_TOKEN}`;

    const req = new NextRequest(`${TEST_APP_ORIGIN}/api/editions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(buildValidEdition()),
    });

    const res = await POST(req);
    expect(getPublisherStore).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);

    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "server_error" });
    expect(res.headers.get("content-security-policy")).toBe(API_CSP);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");

    const logged = errorSpy.mock.calls.flat().map(String).join(" ");
    for (const sensitive of [dbCanary, TEST_PUBLISH_TOKEN]) {
      expect(text).not.toContain(sensitive);
      expect(logged).not.toContain(sensitive);
    }
  });
});
