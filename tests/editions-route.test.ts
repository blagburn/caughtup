import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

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
} from "@/app/api/editions/route";
import type { Slot } from "@/lib/editions";
import { API_CSP } from "@/lib/csp";
import {
  setEditionStoreForTests,
  type EditionStore,
  type EditionStoreTx,
  type InsertEditionInput,
  type StoredEdition,
} from "@/lib/publish/store";
import { FakeEditionStore } from "./fake-edition-store";
import {
  buildValidEdition,
  buildValidStory,
  createChunkedBodyStream,
  createThrowingBodyStream,
  TEST_APP_ORIGIN,
  TEST_PUBLISH_TOKEN,
} from "./publish-fixtures";

const URL_TARGET = `${TEST_APP_ORIGIN}/api/editions`;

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

function postJson(
  body: unknown,
  init: {
    auth?: string | null;
    contentType?: string | null;
    extraHeaders?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(init.extraHeaders);
  if (init.auth !== null) {
    headers.set("authorization", init.auth ?? `Bearer ${TEST_PUBLISH_TOKEN}`);
  }
  if (init.contentType !== null) {
    headers.set("content-type", init.contentType ?? "application/json");
  }
  return new NextRequest(URL_TARGET, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function reorderKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reorderKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).reverse();
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      out[k] = reorderKeysDeep(v);
    }
    return out;
  }
  return value;
}

describe("/api/editions route contract (spec A, AT-1..AT-19)", () => {
  let fakeStore: FakeEditionStore;

  beforeEach(() => {
    vi.clearAllMocks();
    fakeStore = new FakeEditionStore();
    setEditionStoreForTests(fakeStore);
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    setEditionStoreForTests(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("exports runtime = 'nodejs' and dynamic = 'force-dynamic' (spec A)", () => {
    expect(runtime).toBe("nodejs");
    expect(dynamic).toBe("force-dynamic");
  });

  it("AT-1: rejects every invalid auth header and missing/short server token with identical 401, WWW-Authenticate: Bearer, and bodyUsed === false", async () => {
    const sameLenWrong = `test-token-${"b".repeat(60)}`;
    expect(sameLenWrong.length).toBe(TEST_PUBLISH_TOKEN.length);

    const authCases: ReadonlyArray<{
      label: string;
      header: string | null;
      serverToken?: string | undefined;
    }> = [
      { label: "missing header", header: null },
      { label: "Basic x", header: "Basic x" },
      { label: "Bearer with no token", header: "Bearer" },
      { label: "Bearer with trailing space only", header: "Bearer " },
      {
        label: "Bearer  <token> (two spaces)",
        header: `Bearer  ${TEST_PUBLISH_TOKEN}`,
      },
      { label: "wrong short token", header: "Bearer wrong-token" },
      { label: "correct-length wrong token", header: `Bearer ${sameLenWrong}` },
      {
        // Fetch Headers strip trailing HTTP whitespace (space/tab), so a plain
        // trailing space can never reach the handler; the raw-string case is
        // covered in publish-auth.test.ts. A trailing NBSP survives
        // normalization and must still be rejected as whitespace in the token.
        label: "token with trailing whitespace (NBSP)",
        header: `Bearer ${TEST_PUBLISH_TOKEN} `,
      },
      {
        label: "CAUGHTUP_PUBLISH_TOKEN unset",
        header: `Bearer ${TEST_PUBLISH_TOKEN}`,
        serverToken: "",
      },
      {
        label: "CAUGHTUP_PUBLISH_TOKEN 63 chars",
        header: `Bearer ${"c".repeat(63)}`,
        serverToken: "c".repeat(63),
      },
    ];

    let baselineRawBody: string | null = null;

    for (const tc of authCases) {
      if (tc.serverToken !== undefined) {
        if (tc.serverToken === "") {
          delete process.env.CAUGHTUP_PUBLISH_TOKEN;
        } else {
          vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", tc.serverToken);
        }
      } else {
        vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
      }

      const { stream, wasRead } = createThrowingBodyStream();
      const headers = new Headers({ "content-type": "application/json" });
      if (tc.header !== null) headers.set("authorization", tc.header);

      const req = new Request(URL_TARGET, {
        method: "POST",
        headers,
        body: stream,
        duplex: "half",
      } as RequestInit);

      const res = await POST(req);
      expect(res.status, tc.label).toBe(401);
      expect(res.headers.get("www-authenticate"), tc.label).toBe("Bearer");
      expect(wasRead(), `${tc.label}: stream must not be pulled`).toBe(false);
      expect(req.bodyUsed, `${tc.label}: bodyUsed must stay false`).toBe(false);
      expectApiHeaders(res);

      const rawText = await res.text();
      if (baselineRawBody === null) {
        baselineRawBody = rawText;
      } else {
        expect(rawText, `${tc.label}: identical 401 body`).toBe(baselineRawBody);
      }
      expect(JSON.parse(rawText)).toEqual({ error: "unauthorized" });
    }

    expect(fakeStore.insertCalls).toHaveLength(0);
  });

  it("AT-3: runs auth before Content-Type and body size checks (bad token + text/plain + oversized body -> 401, not 415/413)", async () => {
    const { stream, wasRead } = createThrowingBodyStream();
    const req = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        authorization: "Bearer wrong-token",
        "content-type": "text/plain",
        "content-length": "999999",
      },
      body: stream,
      duplex: "half",
    } as RequestInit);

    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    expect(wasRead()).toBe(false);
    expect(req.bodyUsed).toBe(false);
    await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
    expectApiHeaders(res);
  });

  it("gate M51: bad or missing bearer with NO Content-Type header (with and without an oversized Content-Length) -> 401, not 415/413", async () => {
    for (const auth of [null, "Bearer wrong-token"]) {
      for (const contentLength of [null, "999999"]) {
        const { stream, wasRead } = createThrowingBodyStream();
        const headers = new Headers();
        if (auth !== null) headers.set("authorization", auth);
        if (contentLength !== null) headers.set("content-length", contentLength);
        const req = new Request(URL_TARGET, {
          method: "POST",
          headers,
          body: stream,
          duplex: "half",
        } as RequestInit);
        const label = `auth=${String(auth)} content-length=${String(contentLength)}`;
        expect(req.headers.has("content-type"), label).toBe(false);

        const res = await POST(req);
        expect(res.status, label).toBe(401);
        expect(res.headers.get("www-authenticate"), label).toBe("Bearer");
        await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
        expect(wasRead(), label).toBe(false);
        expect(req.bodyUsed, label).toBe(false);
        expectApiHeaders(res);
      }
    }
    expect(fakeStore.insertCalls).toHaveLength(0);
  });

  it("AT-4: returns 415 for wrong or missing Content-Type and accepts application/json & Application/JSON; charset=UTF-8", async () => {
    for (const badType of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data",
      null,
      "application/json; charset=latin1",
    ]) {
      const res = await POST(
        postJson(buildValidEdition(), { contentType: badType }),
      );
      expect(res.status, String(badType)).toBe(415);
      await expect(res.json()).resolves.toEqual({
        error: "unsupported_media_type",
      });
      expectApiHeaders(res);
    }

    const ok1 = await POST(
      postJson(buildValidEdition({ slot: "morning" }), {
        contentType: "application/json",
      }),
    );
    expect(ok1.status).toBe(201);

    // An earlier (date, slot) than ok1, so reusing ok1's story keys does not
    // trigger the spec A.8 repeat-key rule (newSince is only required when a
    // key appeared in an EARLIER edition).
    const ok2 = await POST(
      postJson(buildValidEdition({ date: "2026-11-19", slot: "evening" }), {
        contentType: "Application/JSON; charset=UTF-8",
      }),
    );
    expect(ok2.status).toBe(201);
  });

  it("AT-5: returns 413 for Content-Length > 131072 without reading body, streamed > 131072 without Content-Length, and lying small Content-Length", async () => {
    // 1. Content-Length: 131073 -> 413 without reading stream
    const { stream: throwingStream, wasRead } = createThrowingBodyStream();
    const clReq = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
        "content-type": "application/json",
        "content-length": "131073",
      },
      body: throwingStream,
      duplex: "half",
    } as RequestInit);
    const clRes = await POST(clReq);
    expect(clRes.status).toBe(413);
    expect(wasRead()).toBe(false);
    expect(clReq.bodyUsed).toBe(false);
    await expect(clRes.json()).resolves.toEqual({ error: "payload_too_large" });
    expectApiHeaders(clRes);

    // 2. Streamed 131,073 bytes with no Content-Length
    const chunkA = new Uint8Array(100_000).fill(0x20);
    const chunkB = new Uint8Array(31_073).fill(0x20);
    const streamed = createChunkedBodyStream([chunkA, chunkB]);
    const streamReq = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
        "content-type": "application/json",
      },
      body: streamed.stream,
      duplex: "half",
    } as RequestInit);
    const streamRes = await POST(streamReq);
    expect(streamRes.status).toBe(413);
    await expect(streamRes.json()).resolves.toEqual({
      error: "payload_too_large",
    });
    expectApiHeaders(streamRes);

    // 3. Lying small Content-Length: 8 with 131,073 streamed bytes
    const lying = createChunkedBodyStream([chunkA, chunkB]);
    const lyingReq = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
        "content-type": "application/json",
        "content-length": "8",
      },
      body: lying.stream,
      duplex: "half",
    } as RequestInit);
    const lyingRes = await POST(lyingReq);
    expect(lyingRes.status).toBe(413);
    await expect(lyingRes.json()).resolves.toEqual({
      error: "payload_too_large",
    });
    expectApiHeaders(lyingRes);
  });

  it("AT-6: returns 400 invalid_json for empty body, '{', invalid UTF-8 bytes, top-level array, and null", async () => {
    for (const raw of ["", "{", "[]", "null"]) {
      const res = await POST(postJson(raw));
      expect(res.status, raw).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_json" });
      expectApiHeaders(res);
    }

    const badUtf8Req = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_PUBLISH_TOKEN}`,
        "content-type": "application/json",
      },
      body: new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]),
    });
    const badUtf8Res = await POST(badUtf8Req);
    expect(badUtf8Res.status).toBe(400);
    await expect(badUtf8Res.json()).resolves.toEqual({ error: "invalid_json" });
    expectApiHeaders(badUtf8Res);
  });

  it("AT-7..AT-10 route integration: returns 400 validation_failed without echoing submitted values, and accepts <script> headline as text", async () => {
    const secretSubmittedValue = "SUBMITTED_SECRET_VALUE_DO_NOT_ECHO";
    const badRes = await POST(
      postJson(
        buildValidEdition({
          slot: secretSubmittedValue,
          date: "2026-02-30",
        }),
      ),
    );
    expect(badRes.status).toBe(400);
    expectApiHeaders(badRes);

    const rawText = await badRes.text();
    expect(rawText).not.toContain(secretSubmittedValue);
    const parsed = JSON.parse(rawText) as {
      error: string;
      issues: Array<{ path: string; message: string }>;
    };
    expect(parsed.error).toBe("validation_failed");
    expect(parsed.issues.some((i) => i.path === "/slot")).toBe(true);
    expect(parsed.issues.some((i) => i.path === "/date")).toBe(true);

    // <script>alert(1)</script> in headline is valid plain text (escaped at render time)
    const scriptPayload = buildValidEdition();
    const stories = (scriptPayload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "<script>alert(1)</script>";
    const okRes = await POST(postJson(scriptPayload));
    expect(okRes.status).toBe(201);
  });

  it("gate N2: a lone UTF-16 surrogate escaped in the JSON body is a 400 validation issue, never a store write", async () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "LONE_SURROGATE_MARKER";
    const rawBody = JSON.stringify(payload).replace("LONE_SURROGATE_MARKER", "\\uD800");
    expect(rawBody).toContain('"headline":"\\uD800"');

    const res = await POST(postJson(rawBody));
    expect(res.status).toBe(400);
    expectApiHeaders(res);
    const body = (await res.json()) as {
      error: string;
      issues: Array<{ path: string; message: string }>;
    };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((i) => i.path === "/sections/0/stories/0/headline")).toBe(true);
    expect(fakeStore.insertCalls).toHaveLength(0);
  });

  it("AT-11: assigns identical date-based style to morning and evening, accepts matching style, and rejects mismatching style with 409 style_mismatch", async () => {
    // 2026-11-20 -> B for both morning and evening
    const morningRes = await POST(
      postJson(buildValidEdition({ date: "2026-11-20", slot: "morning" })),
    );
    expect(morningRes.status).toBe(201);
    const morningBody = (await morningRes.json()) as { style: string };
    expect(morningBody.style).toBe("B");

    // Evening with non-overlapping keys so repeat-key rule doesn't fire
    const eveningEdition = buildValidEdition({
      date: "2026-11-20",
      slot: "evening",
      style: "B", // matching optional style
      sections: [
        {
          key: "front",
          title: "Front",
          stories: [buildValidStory("evening-only-story")],
        },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    const eveningRes = await POST(postJson(eveningEdition));
    expect(eveningRes.status).toBe(201);
    await expect(eveningRes.json()).resolves.toEqual({
      url: `${TEST_APP_ORIGIN}/e/2026-11-20/evening`,
      style: "B",
    });

    // Mismatching style on 2026-11-21 (expected A, sent B) -> 409 style_mismatch
    const mismatchRes = await POST(
      postJson(
        buildValidEdition({
          date: "2026-11-21",
          slot: "morning",
          publishedAt: "2026-11-21T12:30:00Z",
          nextEditionAt: "2026-11-22T00:30:00Z",
          style: "B",
        }),
      ),
    );
    expect(mismatchRes.status).toBe(409);
    await expect(mismatchRes.json()).resolves.toEqual({
      error: "style_mismatch",
    });
    expectApiHeaders(mismatchRes);
    expect(fakeStore.editions.has("2026-11-21:morning")).toBe(false);
  });

  it("AT-12: stores edition payload with style stripped and one story row per story with exact section_key and 0-based position", async () => {
    const edition = buildValidEdition({ style: "B" });
    delete edition.readsUsed;

    const res = await POST(postJson(edition));
    expect(res.status).toBe(201);
    expectApiHeaders(res);
    await expect(res.json()).resolves.toEqual({
      url: `${TEST_APP_ORIGIN}/e/2026-11-20/morning`,
      style: "B",
    });

    expect(fakeStore.insertCalls).toHaveLength(1);
    const inserted = fakeStore.insertCalls[0]!;
    expect(inserted.style).toBe("B");
    expect(inserted.reads_used).toBe(0);
    expect("style" in inserted.payload).toBe(false);
    expect(inserted.stories).toEqual([
      { section_key: "front", story_key: "front-lead", position: 0 },
      { section_key: "front", story_key: "front-second", position: 1 },
      { section_key: "ai", story_key: "ai-eval-bench", position: 0 },
      { section_key: "baseball", story_key: "winter-meetings-note", position: 0 },
    ]);

    // Relative URL fallback when APP_ORIGIN is invalid
    vi.stubEnv("APP_ORIGIN", "not-a-valid-origin");
    const relEdition = buildValidEdition({
      date: "2026-11-21",
      publishedAt: "2026-11-21T12:30:00Z",
      nextEditionAt: "2026-11-22T00:30:00Z",
      sections: [
        { key: "front", title: "Front", stories: [buildValidStory("day2-s1")] },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    const relRes = await POST(postJson(relEdition));
    expect(relRes.status).toBe(201);
    await expect(relRes.json()).resolves.toEqual({
      url: "/e/2026-11-21/morning",
      style: "A",
    });
  });

  it("AT-13: idempotent replay returns 200 with identical body and no second insert for exact, key-reordered, and matching-style replays", async () => {
    const edition = buildValidEdition();
    const createRes = await POST(postJson(edition));
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(fakeStore.insertCalls).toHaveLength(1);

    // 1. Exact replay -> 200, no second insert
    const replay1 = await POST(postJson(edition));
    expect(replay1.status).toBe(200);
    await expect(replay1.json()).resolves.toEqual(createdBody);
    expect(fakeStore.insertCalls).toHaveLength(1);
    expectApiHeaders(replay1);

    // 2. Deeply reordered object keys -> 200, no second insert
    const reordered = reorderKeysDeep(edition);
    const replay2 = await POST(postJson(reordered));
    expect(replay2.status).toBe(200);
    await expect(replay2.json()).resolves.toEqual(createdBody);
    expect(fakeStore.insertCalls).toHaveLength(1);

    // 3. Same payload plus matching style: "B" -> 200, no second insert
    const withMatchingStyle = { ...edition, style: "B" };
    const replay3 = await POST(postJson(withMatchingStyle));
    expect(replay3.status).toBe(200);
    await expect(replay3.json()).resolves.toEqual(createdBody);
    expect(fakeStore.insertCalls).toHaveLength(1);
  });

  it("AT-14: returns 409 conflict when payload differs without mutating stored edition, and handles concurrent insert races via re-read", async () => {
    const original = buildValidEdition();
    const res1 = await POST(postJson(original));
    expect(res1.status).toBe(201);

    const snapshotBefore = structuredClone(
      fakeStore.editions.get("2026-11-20:morning"),
    );

    const mutated = buildValidEdition();
    const stories = (mutated.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "Changed headline after publish";

    const conflictRes = await POST(postJson(mutated));
    expect(conflictRes.status).toBe(409);
    await expect(conflictRes.json()).resolves.toEqual({ error: "conflict" });
    expectApiHeaders(conflictRes);
    expect(fakeStore.insertCalls).toHaveLength(1);
    expect(fakeStore.editions.get("2026-11-20:morning")).toEqual(snapshotBefore);

    // Concurrent insert race simulation:
    // First findEdition returns null, insertEditionIfAbsent returns { inserted: false },
    // and the re-read returns either matching payload (200) or different payload (409).
    for (const raceOutcome of ["same", "different"] as const) {
      let findCount = 0;
      let winnerPayload: Record<string, unknown> | null = null;

      const racingStore: EditionStore = {
        async withTransaction<T>(fn: (tx: EditionStoreTx) => Promise<T>): Promise<T> {
          return fn({
            findEdition: async (date: string, slot: Slot): Promise<StoredEdition | null> => {
              findCount += 1;
              if (findCount === 1 || winnerPayload === null) return null;
              return { date, slot, style: "B", payload: winnerPayload };
            },
            findEarlierRepeatedKeys: async () => new Set<string>(),
            insertEditionIfAbsent: async (
              input: InsertEditionInput,
            ): Promise<{ inserted: boolean }> => {
              winnerPayload =
                raceOutcome === "same"
                  ? structuredClone(input.payload)
                  : { ...structuredClone(input.payload), readsUsed: 59 };
              return { inserted: false };
            },
          });
        },
      };

      setEditionStoreForTests(racingStore);
      const raceRes = await POST(postJson(original));
      expect(findCount).toBe(2);
      if (raceOutcome === "same") {
        expect(raceRes.status).toBe(200);
        await expect(raceRes.json()).resolves.toEqual({
          url: `${TEST_APP_ORIGIN}/e/2026-11-20/morning`,
          style: "B",
        });
      } else {
        expect(raceRes.status).toBe(409);
        await expect(raceRes.json()).resolves.toEqual({ error: "conflict" });
      }
    }
  });

  it("AT-15: enforces newSince for story keys seen in earlier editions (not later ones) with exact /sections/i/stories/j/newSince path", async () => {
    // Seed morning edition on 2026-11-20 containing 'ai-eval-bench'
    const morning = buildValidEdition({ date: "2026-11-20", slot: "morning" });
    expect((await POST(postJson(morning))).status).toBe(201);

    // Evening edition on same date repeats 'ai-eval-bench' at /sections/1/stories/0 without newSince -> 400
    const eveningMissingNewSince = buildValidEdition({
      date: "2026-11-20",
      slot: "evening",
      sections: [
        { key: "front", title: "Front", stories: [buildValidStory("eve-fresh")] },
        {
          key: "ai",
          title: "AI",
          stories: [buildValidStory("ai-eval-bench")],
        },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    const missingRes = await POST(postJson(eveningMissingNewSince));
    expect(missingRes.status).toBe(400);
    const missingBody = (await missingRes.json()) as {
      error: string;
      issues: Array<{ path: string; message: string }>;
    };
    expect(missingBody.error).toBe("validation_failed");
    expect(
      missingBody.issues.some((i) => i.path === "/sections/1/stories/0/newSince"),
    ).toBe(true);
    expect(fakeStore.editions.has("2026-11-20:evening")).toBe(false);

    // Same evening edition WITH newSince -> 201
    const eveningWithNewSince = buildValidEdition({
      date: "2026-11-20",
      slot: "evening",
      sections: [
        { key: "front", title: "Front", stories: [buildValidStory("eve-fresh")] },
        {
          key: "ai",
          title: "AI",
          stories: [
            buildValidStory("ai-eval-bench", {
              newSince: "Leaderboard updated with two new open-weights runs.",
            }),
          ],
        },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    expect((await POST(postJson(eveningWithNewSince))).status).toBe(201);

    // Backfilling an EARLIER edition (2026-11-19 evening) with 'eve-fresh' (which only exists in LATER 2026-11-20 evening) -> no newSince needed -> 201
    const earlierBackfill = buildValidEdition({
      date: "2026-11-19",
      slot: "evening",
      publishedAt: "2026-11-19T23:30:00Z",
      nextEditionAt: "2026-11-20T12:30:00Z",
      sections: [
        { key: "front", title: "Front", stories: [buildValidStory("eve-fresh")] },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    expect((await POST(postJson(earlierBackfill))).status).toBe(201);
  });

  it("AT-16: returns 500 server_error on DB throw without leaking token, connection string, or payload into logs; returns 503 when DB URL is unset", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const dbSecretCanary = "db-secret-canary-never-log";
    const runtimeDbUrl = [
      `${"post"}${"gres"}://caughtup_publisher`,
      `${dbSecretCanary}@pooler.invalid:6543/caughtup`,
    ].join(":");
    vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", runtimeDbUrl);

    const payloadCanary = "Payload-Headline-Canary-Never-Log-7788";
    const edition = buildValidEdition();
    ((edition.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[])[0]!.headline = payloadCanary;

    const throwingStore: EditionStore = {
      async withTransaction() {
        throw new Error(
          `db failure url=${runtimeDbUrl} auth=${TEST_PUBLISH_TOKEN} data=${payloadCanary}`,
        );
      },
    };
    setEditionStoreForTests(throwingStore);

    const res500 = await POST(postJson(edition));
    expect(res500.status).toBe(500);
    expectApiHeaders(res500);
    const body500 = await res500.text();
    expect(JSON.parse(body500)).toEqual({ error: "server_error" });

    const allLogged = [
      ...errorSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...infoSpy.mock.calls,
      ...logSpy.mock.calls,
    ]
      .flat()
      .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      .join(" ");

    for (const sensitive of [
      TEST_PUBLISH_TOKEN,
      runtimeDbUrl,
      dbSecretCanary,
      payloadCanary,
    ]) {
      expect(body500).not.toContain(sensitive);
      expect(allLogged).not.toContain(sensitive);
    }

    // CAUGHTUP_PUBLISHER_DB_URL unset (with no test store override) -> 503 after auth + validation
    setEditionStoreForTests(null);
    delete process.env.CAUGHTUP_PUBLISHER_DB_URL;

    // Bad auth still returns 401 when DB URL is unset
    const unauthWhenNoDb = await POST(postJson(edition, { auth: "Bearer bad" }));
    expect(unauthWhenNoDb.status).toBe(401);

    // Invalid payload still returns 400 when DB URL is unset
    const badJsonWhenNoDb = await POST(postJson("{"));
    expect(badJsonWhenNoDb.status).toBe(400);

    // Valid authenticated request returns 503 unavailable
    const res503 = await POST(postJson(edition));
    expect(res503.status).toBe(503);
    await expect(res503.json()).resolves.toEqual({ error: "unavailable" });
    expectApiHeaders(res503);
  });

  it("AT-18: returns 405 method_not_allowed with Allow: POST, no-store, and API security headers for GET, PUT, PATCH, DELETE, OPTIONS, and HEAD without reading body", async () => {
    const jsonMethods = [
      { method: "GET", fn: GET },
      { method: "PUT", fn: PUT },
      { method: "PATCH", fn: PATCH },
      { method: "DELETE", fn: DELETE },
      { method: "OPTIONS", fn: OPTIONS },
    ] as const;

    for (const { method, fn } of jsonMethods) {
      const { stream, wasRead } = createThrowingBodyStream();
      const req =
        method === "GET" || method === "OPTIONS"
          ? new NextRequest(URL_TARGET, { method })
          : new Request(URL_TARGET, {
              method,
              body: stream,
              duplex: "half",
            } as RequestInit);

      const res = await fn(req);
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow"), method).toBe("POST");
      expect(wasRead(), method).toBe(false);
      expect(req.bodyUsed, method).toBe(false);
      expectApiHeaders(res);
      await expect(res.json()).resolves.toEqual({ error: "method_not_allowed" });
    }

    const headReq = new NextRequest(URL_TARGET, { method: "HEAD" });
    const headRes = await HEAD(headReq);
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("POST");
    expectApiHeaders(headRes);
  });

  it("AT-19: attaches X-Robots-Tag noindex, Cache-Control: no-store, and API_CSP to every status code (201/200/400/401/405/409/413/415/500/503)", async () => {
    const edition = buildValidEdition();

    const r201 = await POST(postJson(edition));
    expect(r201.status).toBe(201);
    expectApiHeaders(r201);

    const r200 = await POST(postJson(edition));
    expect(r200.status).toBe(200);
    expectApiHeaders(r200);

    const r409 = await POST(
      postJson(buildValidEdition({ style: "A" })), // 2026-11-20 is B
    );
    expect(r409.status).toBe(409);
    expectApiHeaders(r409);

    const r400 = await POST(postJson("{"));
    expect(r400.status).toBe(400);
    expectApiHeaders(r400);

    const r401 = await POST(postJson(edition, { auth: null }));
    expect(r401.status).toBe(401);
    expectApiHeaders(r401);

    const r415 = await POST(postJson(edition, { contentType: "text/plain" }));
    expect(r415.status).toBe(415);
    expectApiHeaders(r415);

    const r413 = await POST(
      postJson(edition, { extraHeaders: { "content-length": "200000" } }),
    );
    expect(r413.status).toBe(413);
    expectApiHeaders(r413);

    const r405 = await GET(new NextRequest(URL_TARGET, { method: "GET" }));
    expect(r405.status).toBe(405);
    expectApiHeaders(r405);
  });
});
