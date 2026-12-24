import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET } from "@/app/api/config/route";
import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import { setReaderConfigReaderForTests } from "@/lib/db/reader-config-reader";
import { toRunnerConfigPayload } from "@/lib/reader-config/runner-payload";
import { resetPublishRateLimitForTests } from "@/lib/publish/rate-limit";
import { TEST_APP_ORIGIN, TEST_PUBLISH_TOKEN } from "./publish-fixtures";

describe("GET /api/config", () => {
  beforeEach(() => {
    resetPublishRateLimitForTests();
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    setReaderConfigReaderForTests({
      readConfig: async () => DEFAULT_READER_CONFIG,
    });
  });

  afterEach(() => {
    setReaderConfigReaderForTests(null);
    resetPublishRateLimitForTests();
    vi.unstubAllEnvs();
  });

  it("returns runner payload for bearer auth", async () => {
    const req = new NextRequest(`${TEST_APP_ORIGIN}/api/config`, {
      headers: { authorization: `Bearer ${TEST_PUBLISH_TOKEN}` },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(toRunnerConfigPayload(DEFAULT_READER_CONFIG));
    expect(body.readingTheme).toBeUndefined();
  });

  it("returns 401 without token", async () => {
    const req = new NextRequest(`${TEST_APP_ORIGIN}/api/config`);
    const res = await GET(req);
    expect(res.status).toBe(401);
  });
});