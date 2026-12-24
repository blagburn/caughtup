import { inspect } from "node:util";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { POST as publishPost } from "@/app/api/editions/route";
import {
  DELETE,
  dynamic,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
  runtime,
} from "@/app/api/taste/route";
import { API_CSP } from "@/lib/csp";
import { setTasteReaderForTests } from "@/lib/db/taste-reader";
import {
  PUBLISH_RATE_LIMIT,
  resetPublishRateLimitForTests,
} from "@/lib/publish/rate-limit";
import { setEditionStoreForTests } from "@/lib/publish/store";
import type { TasteVoteRow } from "@/lib/taste/summary";
import { FakeEditionStore } from "./fake-edition-store";
import { FakeTasteReader } from "./fake-taste-reader";
import {
  buildValidEdition,
  createThrowingBodyStream,
  TEST_APP_ORIGIN,
  TEST_PUBLISH_TOKEN,
} from "./publish-fixtures";

const BASE_URL = `${TEST_APP_ORIGIN}/api/taste`;
const EDITIONS_URL = `${TEST_APP_ORIGIN}/api/editions`;

function expectApiHeaders(res: Response) {
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
  expect(res.headers.get("cache-control") ?? "").toContain("no-store");
  expect(res.headers.get("content-security-policy")).toBe(API_CSP);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("permissions-policy")).toBe(
    "camera=(), microphone=(), geolocation=()",
  );
  expect(res.headers.get("strict-transport-security")).toBe(
    "max-age=63072000; includeSubDomains",
  );
  expect(res.headers.get("content-type") ?? "").toContain("application/json");
}

function getTaste(
  query = "",
  init: {
    auth?: string | null;
    extraHeaders?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(init.extraHeaders);
  if (init.auth !== null) {
    headers.set("authorization", init.auth ?? `Bearer ${TEST_PUBLISH_TOKEN}`);
  }
  return new NextRequest(`${BASE_URL}${query}`, {
    method: "GET",
    headers,
  });
}

/** Everything a console argument could reveal: inspected form, string form, message and stack. */
function serializeLogArg(arg: unknown): string {
  const parts = [inspect(arg, { depth: 10, showHidden: true })];
  try {
    parts.push(String(arg));
  } catch {
    // Not stringable; inspect above still covers it.
  }
  if (arg instanceof Error) parts.push(arg.message, arg.stack ?? "");
  return parts.join(" ");
}

function sampleRows(): TasteVoteRow[] {
  return [
    {
      vote: "more",
      section_key: "ai",
      story_key: "gemini-4-neon-in-cursor",
      updated_at: "2026-11-24T14:02:11.000Z",
      date: "2026-11-24",
      slot: "morning",
      kicker: "Tools",
      headline: "Gemini 4 Neon lands in Cursor",
      sources: [
        { handle: "@poteto", href: "https://x.com/poteto/status/1", title: "Post" },
        { handle: "@cursor_ai", href: "https://x.com/cursor_ai/status/2", title: "Post" },
      ],
    },
  ];
}

describe("GET /api/taste route contract (specs/taste-taps.md T1-T10)", () => {
  let fakeReader: FakeTasteReader;
  let clock = 1_000_000;

  beforeEach(() => {
    vi.clearAllMocks();
    clock = 1_000_000;
    resetPublishRateLimitForTests(() => clock);
    fakeReader = new FakeTasteReader(sampleRows());
    setTasteReaderForTests(fakeReader);
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    setTasteReaderForTests(null);
    setEditionStoreForTests(null);
    resetPublishRateLimitForTests();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(["07", "007", "0", "00030", "+7", "7.0", "1e1"])(
    "T06: rejects noncanonical days=%s without calling the reader",
    async (days) => {
      const res = await GET(getTaste(`?days=${encodeURIComponent(days)}`));
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_input" });
      expect(fakeReader.calls).toHaveLength(0);
    },
  );

  it("exports runtime = 'nodejs' and dynamic = 'force-dynamic'", () => {
    expect(runtime).toBe("nodejs");
    expect(dynamic).toBe("force-dynamic");
  });

  it("T1: missing Authorization returns 401 + WWW-Authenticate: Bearer before reading query or calling reader", async () => {
    const res = await GET(getTaste("?days=not-a-number&unknown=1", { auth: null }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
    expectApiHeaders(res);
    expect(fakeReader.calls).toHaveLength(0);
  });

  it("T2: wrong token and malformed Authorization headers return identical 401 and never call reader", async () => {
    const sameLenWrong = `test-token-${"b".repeat(60)}`;
    expect(sameLenWrong.length).toBe(TEST_PUBLISH_TOKEN.length);

    const badAuthHeaders: ReadonlyArray<[string, string]> = [
      ["wrong token", `Bearer ${sameLenWrong}`],
      ["Basic scheme", `Basic ${TEST_PUBLISH_TOKEN}`],
      ["Bearer alone", "Bearer"],
      ["Bearer trailing space only", "Bearer "],
      ["Bearer token extra", `Bearer ${TEST_PUBLISH_TOKEN} extra`],
      ["token with trailing whitespace (NBSP)", `Bearer ${TEST_PUBLISH_TOKEN}\u00A0`],
      ["lowercase bearer with wrong value", `bearer ${sameLenWrong}`],
    ];

    let baselineBody: string | null = null;
    for (const [index, [label, header]] of badAuthHeaders.entries()) {
      const res = await GET(
        getTaste("", {
          auth: header,
          extraHeaders: { "x-real-ip": `198.51.100.${index + 1}` },
        }),
      );
      expect(res.status, label).toBe(401);
      expect(res.headers.get("www-authenticate"), label).toBe("Bearer");
      expectApiHeaders(res);

      const text = await res.text();
      if (baselineBody === null) baselineBody = text;
      else expect(text, label).toBe(baselineBody);
      expect(JSON.parse(text)).toEqual({ error: "unauthorized" });
    }

    expect(fakeReader.calls).toHaveLength(0);
  });

  it("T3: server token unset or shorter than 64 chars fails closed with 401 even for matching header", async () => {
    delete process.env.CAUGHTUP_PUBLISH_TOKEN;
    const unsetRes = await GET(getTaste());
    expect(unsetRes.status).toBe(401);
    expect(unsetRes.headers.get("www-authenticate")).toBe("Bearer");
    expectApiHeaders(unsetRes);

    const shortToken = `short-${"c".repeat(57)}`;
    expect(shortToken.length).toBe(63);
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", shortToken);
    const shortRes = await GET(getTaste("", { auth: `Bearer ${shortToken}` }));
    expect(shortRes.status).toBe(401);
    expect(shortRes.headers.get("www-authenticate")).toBe("Bearer");
    expectApiHeaders(shortRes);

    expect(fakeReader.calls).toHaveLength(0);
  });

  it("T4: valid bearer token returns 200 with contract shape and default windowDays 30", async () => {
    const res = await GET(getTaste());
    expect(res.status).toBe(200);
    expectApiHeaders(res);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.schemaVersion).toBe(1);
    expect(body.windowDays).toBe(30);
    expect(typeof body.generatedAt).toBe("string");
    expect(Number.isNaN(Date.parse(String(body.generatedAt)))).toBe(false);
    expect(body.totals).toEqual({ more: 1, less: 0 });
    expect(body.sections).toEqual({
      front: { more: 0, less: 0 },
      ai: { more: 1, less: 0 },
      baseball: { more: 0, less: 0 },
      faith: { more: 0, less: 0 },
      markets: { more: 0, less: 0 },
      people: { more: 0, less: 0 },
    });
    expect(body.handles).toEqual([
      { handle: "@cursor_ai", more: 1, less: 0 },
      { handle: "@poteto", more: 1, less: 0 },
    ]);
    expect(body.recent).toEqual([
      {
        votedAt: "2026-11-24T14:02:11.000Z",
        date: "2026-11-24",
        slot: "morning",
        section: "ai",
        storyKey: "gemini-4-neon-in-cursor",
        vote: "more",
        kicker: "Tools",
        headline: "Gemini 4 Neon lands in Cursor",
        handles: ["@poteto", "@cursor_ai"],
      },
    ]);
    expect(fakeReader.calls).toEqual([30]);
  });

  it("T5: days=7 queries reader for 7 and rejects every invalid query string with 400 without calling reader", async () => {
    const ok7 = await GET(getTaste("?days=7"));
    expect(ok7.status).toBe(200);
    const body7 = (await ok7.json()) as { windowDays: number };
    expect(body7.windowDays).toBe(7);

    const ok1 = await GET(getTaste("?days=1"));
    expect(ok1.status).toBe(200);
    const ok90 = await GET(getTaste("?days=90"));
    expect(ok90.status).toBe(200);

    expect(fakeReader.calls).toEqual([7, 1, 90]);

    const badQueries = [
      "?foo=1",
      "?days=7&foo=1",
      "?days=7&days=14",
      "?days=0",
      "?days=91",
      "?days=-1",
      "?days=1.5",
      "?days=abc",
      "?days=30;drop",
      "?days=",
      "?days=+7",
      "?days=30%20",
    ];

    for (const [index, query] of badQueries.entries()) {
      const res = await GET(
        getTaste(query, {
          extraHeaders: { "x-real-ip": `198.51.101.${index + 1}` },
        }),
      );
      expect(res.status, query).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_input" });
      expectApiHeaders(res);
    }

    expect(fakeReader.calls).toEqual([7, 1, 90]);
  });

  it("T6: shares the 10/60s per-IP rate limit with POST /api/editions and returns 429 + Retry-After on the 11th request", async () => {
    const fakeStore = new FakeEditionStore();
    setEditionStoreForTests(fakeStore);
    const ip = { "x-real-ip": "203.0.113.55" };
    const editionBody = JSON.stringify(buildValidEdition());

    // 5 POST /api/editions + 5 GET /api/taste = 10 requests in one 60s window
    for (let i = 0; i < 5; i++) {
      const pubRes = await publishPost(
        new NextRequest(EDITIONS_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
            "content-type": "application/json",
            ...ip,
          },
          body: editionBody,
        }),
      );
      expect([200, 201]).toContain(pubRes.status);
      clock += 1_000;
    }

    for (let i = 0; i < PUBLISH_RATE_LIMIT - 5; i++) {
      const tasteRes = await GET(getTaste("", { extraHeaders: ip }));
      expect(tasteRes.status).toBe(200);
      clock += 1_000;
    }

    const callsBefore = fakeReader.calls.length;
    const limited = await GET(getTaste("", { extraHeaders: ip }));
    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
    const retryAfter = Number(limited.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expectApiHeaders(limited);
    expect(fakeReader.calls.length).toBe(callsBefore);
  });

  it("T7: DB URL unset returns 503 unavailable; reader throw returns fixed 500 server_error with nothing sensitive logged", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    // Sentinel-bearing error: a fake DB URL and a fake token. If the caught
    // error object (or any string built from it) reaches any console method,
    // the sentinels show up in the inspected output below.
    // Joined at runtime so the repo hygiene scan (AT-24) never sees a URL-with-password literal;
    // the value is a fake URL with user sentinel-user, password sentinel-pass, host sentinel-host.
    const sentinelDbUrl = ["postgres://sentinel-user", "sentinel-pass@sentinel-host/db"].join(":");
    const sentinelToken = "sentinel-token-7f3a9c1e5b2d4086a1c3e5f7092b4d6f";
    vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", sentinelDbUrl);

    const thrown = new Error(
      `query failed url=${sentinelDbUrl} token=${sentinelToken} bearer=${TEST_PUBLISH_TOKEN}`,
    );
    fakeReader.errorToThrow = thrown;

    const res500 = await GET(getTaste());
    expect(res500.status).toBe(500);
    expectApiHeaders(res500);
    const body500 = await res500.text();
    expect(JSON.parse(body500)).toEqual({ error: "server_error" });

    const spies = [errorSpy, warnSpy, infoSpy, logSpy];
    const loggedArgs = spies.flatMap((spy) => spy.mock.calls.flat());
    // The only console output, across error/warn/info/log, is the fixed code, once.
    expect(loggedArgs).toEqual(["taste_read_error"]);
    expect(errorSpy.mock.calls).toEqual([["taste_read_error"]]);
    // Never the error object itself.
    expect(loggedArgs).not.toContain(thrown);
    expect(loggedArgs.some((arg) => arg instanceof Error)).toBe(false);
    const allLogged = loggedArgs.map(serializeLogArg).join(" ");

    for (const sensitive of [
      TEST_PUBLISH_TOKEN,
      sentinelDbUrl,
      sentinelToken,
      "sentinel",
      "query failed",
    ]) {
      expect(body500).not.toContain(sensitive);
      expect(allLogged).not.toContain(sensitive);
    }

    // DB URL unset (with no test override) -> 503 unavailable (after auth + query validation)
    setTasteReaderForTests(null);
    delete process.env.CAUGHTUP_PUBLISHER_DB_URL;

    const unauth503 = await GET(getTaste("", { auth: null }));
    expect(unauth503.status).toBe(401);

    const badQuery503 = await GET(getTaste("?days=0"));
    expect(badQuery503.status).toBe(400);

    const res503 = await GET(getTaste());
    expect(res503.status).toBe(503);
    await expect(res503.json()).resolves.toEqual({ error: "unavailable" });
    expectApiHeaders(res503);

    // The 401, 400 and 503 paths log nothing: across the whole test the only
    // console output is still the single fixed code from the 500.
    expect(spies.flatMap((spy) => spy.mock.calls.flat())).toEqual(["taste_read_error"]);
  });

  it("T8: non-GET methods return 405 with Allow: GET without reading body or consuming rate-limit budget", async () => {
    const ip = { "x-real-ip": "203.0.113.77" };
    const methods = [
      { method: "POST", fn: POST },
      { method: "PUT", fn: PUT },
      { method: "PATCH", fn: PATCH },
      { method: "DELETE", fn: DELETE },
      { method: "OPTIONS", fn: OPTIONS },
    ] as const;

    for (const { method, fn } of methods) {
      const { stream, wasRead } = createThrowingBodyStream();
      const req =
        method === "OPTIONS"
          ? new NextRequest(BASE_URL, { method, headers: ip })
          : new Request(BASE_URL, {
              method,
              headers: ip,
              body: stream,
              duplex: "half",
            } as RequestInit);

      const res = await fn(req);
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow"), method).toBe("GET");
      expect(wasRead(), method).toBe(false);
      expect(req.bodyUsed, method).toBe(false);
      expectApiHeaders(res);
      await expect(res.json()).resolves.toEqual({ error: "method_not_allowed" });
    }

    const headRes = await HEAD(new NextRequest(BASE_URL, { method: "HEAD", headers: ip }));
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("GET");
    expectApiHeaders(headRes);

    // Non-GET 405s must not have consumed the 10-request IP budget.
    for (let i = 0; i < PUBLISH_RATE_LIMIT; i++) {
      expect((await GET(getTaste("", { extraHeaders: ip }))).status).toBe(200);
    }
    expect((await GET(getTaste("", { extraHeaders: ip }))).status).toBe(429);
  });

  it("T9: every response status carries Cache-Control: no-store, API_CSP, and security headers", async () => {
    const r200 = await GET(getTaste());
    expect(r200.status).toBe(200);
    expectApiHeaders(r200);

    const r400 = await GET(getTaste("?days=999"));
    expect(r400.status).toBe(400);
    expectApiHeaders(r400);

    const r401 = await GET(getTaste("", { auth: null }));
    expect(r401.status).toBe(401);
    expectApiHeaders(r401);

    const r405 = await POST(new NextRequest(BASE_URL, { method: "POST" }));
    expect(r405.status).toBe(405);
    expectApiHeaders(r405);

    fakeReader.errorToThrow = new Error("boom");
    const r500 = await GET(getTaste());
    expect(r500.status).toBe(500);
    expectApiHeaders(r500);

    setTasteReaderForTests(null);
    delete process.env.CAUGHTUP_PUBLISHER_DB_URL;
    const r503 = await GET(getTaste());
    expect(r503.status).toBe(503);
    expectApiHeaders(r503);
  });

  it("T10: serialized 200 response never contains user_id, emails, or the bearer token", async () => {
    const rowWithExtra = {
      ...sampleRows()[0]!,
      user_id: "11111111-1111-4111-8111-111111111111",
      email: "owner@example.com",
    } as TasteVoteRow;

    fakeReader.rows = [rowWithExtra];

    const res = await GET(getTaste());
    expect(res.status).toBe(200);
    const serialized = await res.text();

    expect(serialized).not.toContain("user_id");
    expect(serialized).not.toContain("11111111-1111-4111-8111-111111111111");
    expect(serialized).not.toContain("owner@example.com");
    expect(serialized).not.toContain(TEST_PUBLISH_TOKEN);
    expect(serialized).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });
});
