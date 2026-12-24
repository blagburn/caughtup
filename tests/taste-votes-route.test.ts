import { inspect } from "node:util";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/edition-b.json";

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

vi.mock("server-only", () => ({}));

import {
  dynamic,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
  runtime,
} from "@/app/api/votes/route";
import { requireMattApi } from "@/lib/auth/require-matt-api";
import * as mattApi from "@/lib/auth/require-matt-api";
import {
  resetPublishRateLimitForTests,
  resetVoteRateLimitForTests,
} from "@/lib/publish/rate-limit";
import { API_CSP } from "@/lib/csp";
import { findStorySection } from "@/lib/taste/edition-story";
import {
  createChunkedBodyStream,
  createThrowingBodyStream,
  TEST_APP_ORIGIN,
} from "./publish-fixtures";

const URL_TARGET = `${TEST_APP_ORIGIN}/api/votes`;
const ALLOWED_EMAIL = "owner@example.com";
const MATT_USER_ID = "11111111-1111-4111-8111-111111111111";
const EDITION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11";

interface EditionRowStub {
  id: string;
  date: string;
  slot: string;
  payload: unknown;
}

interface UpsertRecord {
  values: unknown;
  options: unknown;
}

interface DeleteRecord {
  filters: Array<[string, unknown]>;
}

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

function defaultEditionRow(): EditionRowStub {
  return {
    id: EDITION_ID,
    date: "2026-11-24",
    slot: "evening",
    payload: JSON.parse(JSON.stringify(fixture)) as unknown,
  };
}

function setupFakeSupabase(
  options: {
    user?: { id: string; email?: string } | null;
    authError?: Error | null;
    authThrows?: Error | null;
    editionResult?: { data: EditionRowStub | null; error: unknown };
    editionThrows?: Error | null;
    writeError?: { message: string } | null;
    writeThrows?: Error | null;
  } = {},
) {
  const user =
    options.user === undefined
      ? { id: MATT_USER_ID, email: ALLOWED_EMAIL }
      : options.user;

  const fromCalls: string[] = [];
  const editionEqCalls: Array<[string, unknown]> = [];
  const upsertCalls: UpsertRecord[] = [];
  const deleteCalls: DeleteRecord[] = [];

  const getUser = vi.fn(async () => {
    if (options.authThrows) throw options.authThrows;
    return {
      data: { user },
      error: options.authError ?? (user ? null : new Error("Auth session missing")),
    };
  });

  const getSession = vi.fn(async () => ({
    data: {
      session: {
        user: { id: "forged-cookie-user", email: ALLOWED_EMAIL },
      },
    },
    error: null,
  }));

  const fromMock = vi.fn((table: string) => {
    fromCalls.push(table);

    if (table === "editions") {
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          editionEqCalls.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          if (options.editionThrows) throw options.editionThrows;
          return (
            options.editionResult ?? {
              data: defaultEditionRow(),
              error: null,
            }
          );
        },
      };
      return builder;
    }

    if (table === "taste_votes") {
      return {
        upsert(values: unknown, upsertOptions?: unknown) {
          upsertCalls.push({ values, options: upsertOptions });
          const run = async () => {
            if (options.writeThrows) throw options.writeThrows;
            return { data: null, error: options.writeError ?? null };
          };
          const promise = run();
          return Object.assign(promise, {
            select: () => promise,
          });
        },
        delete() {
          const filters: Array<[string, unknown]> = [];
          const record: DeleteRecord = { filters };
          deleteCalls.push(record);
          const chain = {
            eq(column: string, value: unknown) {
              filters.push([column, value]);
              return chain;
            },
            then<TResult1 = unknown, TResult2 = never>(
              onfulfilled?: ((value: { data: null; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              const run = async () => {
                if (options.writeThrows) throw options.writeThrows;
                return { data: null, error: options.writeError ?? null };
              };
              return run().then(onfulfilled, onrejected);
            },
          };
          return chain;
        },
      };
    }

    throw new Error(`Unexpected table queried: ${table}`);
  });

  createClientMock.mockResolvedValue({
    auth: { getUser, getSession },
    from: fromMock,
  });

  return {
    getUser,
    getSession,
    fromMock,
    fromCalls,
    editionEqCalls,
    upsertCalls,
    deleteCalls,
  };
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

function postVote(
  body: unknown,
  init: {
    origin?: string | null;
    contentType?: string | null;
    extraHeaders?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(init.extraHeaders);
  if (init.origin !== null) {
    headers.set("origin", init.origin ?? TEST_APP_ORIGIN);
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

describe("POST /api/votes route contract (specs/taste-taps.md V1-V14)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("exports runtime = 'nodejs' and dynamic = 'force-dynamic'", () => {
    expect(runtime).toBe("nodejs");
    expect(dynamic).toBe("force-dynamic");
  });

  it("V1: signed-in Matt voting 'more' on a real story upserts with user_id, server-derived section_key, edition_id, and story_key", async () => {
    expect(findStorySection(fixture, "apple-ai-agent")).toBe("ai");
    expect(findStorySection(fixture, "anthropic-first-day")).toBe("front");
    expect(findStorySection(fixture, "missing-key")).toBeNull();
    expect(findStorySection(null, "apple-ai-agent")).toBeNull();

    const fake = setupFakeSupabase();
    const res = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ vote: "more" });
    expectApiHeaders(res);

    expect(fake.getUser).toHaveBeenCalledTimes(1);
    expect(fake.getSession).not.toHaveBeenCalled();
    expect(fake.upsertCalls).toHaveLength(1);
    expect(fake.deleteCalls).toHaveLength(0);
    expect(fake.upsertCalls[0]!.values).toEqual({
      user_id: MATT_USER_ID,
      edition_id: EDITION_ID,
      section_key: "ai",
      story_key: "apple-ai-agent",
      vote: "more",
    });
    expect(fake.upsertCalls[0]!.options).toEqual({
      onConflict: "user_id,edition_id,story_key",
    });

    // The stored payload decides the section. Move the same story key into the
    // "faith" section of the stored edition (a section no client value or key
    // name would suggest): the upsert follows the stored payload.
    const moved = defaultEditionRow();
    const payload = moved.payload as {
      sections: Array<{ key: string; stories: Array<{ key: string }> }>;
    };
    const aiSection = payload.sections.find((section) => section.key === "ai")!;
    const faithSection = payload.sections.find((section) => section.key === "faith")!;
    const storyIndex = aiSection.stories.findIndex((story) => story.key === "apple-ai-agent");
    faithSection.stories.push(...aiSection.stories.splice(storyIndex, 1));
    expect(findStorySection(moved.payload, "apple-ai-agent")).toBe("faith");

    const movedFake = setupFakeSupabase({ editionResult: { data: moved, error: null } });
    const movedRes = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(movedRes.status).toBe(200);
    expect(movedFake.upsertCalls).toHaveLength(1);
    expect(movedFake.upsertCalls[0]!.values).toEqual({
      user_id: MATT_USER_ID,
      edition_id: EDITION_ID,
      section_key: "faith",
      story_key: "apple-ai-agent",
      vote: "more",
    });
  });

  it("V2: signed-in Matt voting 'none' executes one delete scoped to (user_id, edition_id, story_key) and is idempotent", async () => {
    const fake = setupFakeSupabase();
    const res = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "none",
      }),
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ vote: "none" });
    expectApiHeaders(res);

    expect(fake.upsertCalls).toHaveLength(0);
    expect(fake.deleteCalls).toHaveLength(1);
    // The delete is scoped by all three filters, user_id = user.id included
    // (RLS is a backstop, not the only scope), and by nothing else.
    const filters = fake.deleteCalls[0]!.filters;
    expect(filters).toHaveLength(3);
    expect(new Map(filters)).toEqual(
      new Map<string, unknown>([
        ["user_id", MATT_USER_ID],
        ["edition_id", EDITION_ID],
        ["story_key", "apple-ai-agent"],
      ]),
    );

    // Second 'none' when no row exists stays 200 idempotently.
    const res2 = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "none",
      }),
    );
    expect(res2.status).toBe(200);
    await expect(res2.json()).resolves.toEqual({ vote: "none" });
  });

  it("V3: Matt switching 'more' -> 'less' performs one upsert with vote 'less'", async () => {
    const fake = setupFakeSupabase();

    const first = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "anthropic-first-day",
        vote: "more",
      }),
    );
    expect(first.status).toBe(200);

    const second = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "anthropic-first-day",
        vote: "less",
      }),
    );
    expect(second.status).toBe(200);
    await expect(second.json()).resolves.toEqual({ vote: "less" });
    expectApiHeaders(second);

    expect(fake.upsertCalls).toHaveLength(2);
    expect(fake.upsertCalls[1]!.values).toEqual({
      user_id: MATT_USER_ID,
      edition_id: EDITION_ID,
      section_key: "front",
      story_key: "anthropic-first-day",
      vote: "less",
    });
    expect(fake.deleteCalls).toHaveLength(0);
  });

  it("V4: no session (getUser null, error, or throw) returns 401 unauthorized and never calls from()", async () => {
    const cases = [
      { label: "getUser returns null user", opts: { user: null, authError: null } },
      { label: "getUser returns auth error", opts: { user: null, authError: new Error("expired") } },
      { label: "getUser throws", opts: { user: null, authThrows: new Error("network down") } },
    ];

    for (const tc of cases) {
      const fake = setupFakeSupabase(tc.opts);
      const req = postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      });

      const gate = await requireMattApi(req);
      expect(gate, tc.label).toEqual({ ok: false, status: 401, error: "unauthorized" });

      const res = await POST(req);
      expect(res.status, tc.label).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
      expectApiHeaders(res);
      expect(fake.fromMock, tc.label).not.toHaveBeenCalled();
      expect(fake.getSession, tc.label).not.toHaveBeenCalled();
    }
  });

  it("V5: session for another email returns 403 forbidden and never reads or writes", async () => {
    for (const email of [
      "other@example.com",
      "owner+tag@example.com",
      "owner@example.com.evil.com",
      "",
    ]) {
      const fake = setupFakeSupabase({
        user: { id: "22222222-2222-4222-8222-222222222222", email },
        authError: null,
      });

      const req = postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      });

      const gate = await requireMattApi(req);
      expect(gate, email).toEqual({ ok: false, status: 403, error: "forbidden" });

      const res = await POST(req);
      expect(res.status, email).toBe(403);
      await expect(res.json()).resolves.toEqual({ error: "forbidden" });
      expectApiHeaders(res);
      expect(fake.fromMock, email).not.toHaveBeenCalled();
    }
  });

  it("V6: missing or mismatched Origin returns 403 forbidden before touching Supabase or reading body", async () => {
    const badOrigins: ReadonlyArray<string | null> = [
      null,
      "https://evil.example",
      "null",
      "http://your-app.example.com",
      "https://your-app.example.com:8443",
      `${TEST_APP_ORIGIN}/extra`,
    ];

    for (const origin of badOrigins) {
      setupFakeSupabase();
      const { stream, wasRead } = createThrowingBodyStream();
      const headers = new Headers({ "content-type": "application/json" });
      if (origin !== null) headers.set("origin", origin);

      const req = new Request(URL_TARGET, {
        method: "POST",
        headers,
        body: stream,
        duplex: "half",
      } as RequestInit);

      const res = await POST(req);
      expect(res.status, String(origin)).toBe(403);
      await expect(res.json()).resolves.toEqual({ error: "forbidden" });
      expectApiHeaders(res);
      expect(createClientMock, String(origin)).not.toHaveBeenCalled();
      expect(wasRead(), String(origin)).toBe(false);
      expect(req.bodyUsed, String(origin)).toBe(false);
    }
  });

  it("V7: ALLOWED_EMAIL or APP_ORIGIN unset or invalid fails closed with 403 and no DB/auth calls", async () => {
    setupFakeSupabase();

    delete process.env.ALLOWED_EMAIL;
    delete process.env.ALLOWED_X_USER_ID;
    const noEmailRes = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(noEmailRes.status).toBe(403);
    await expect(noEmailRes.json()).resolves.toEqual({ error: "forbidden" });
    expectApiHeaders(noEmailRes);
    expect(createClientMock).not.toHaveBeenCalled();

    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    delete process.env.APP_ORIGIN;
    const noOriginRes = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(noOriginRes.status).toBe(403);
    await expect(noOriginRes.json()).resolves.toEqual({ error: "forbidden" });
    expectApiHeaders(noOriginRes);
    expect(createClientMock).not.toHaveBeenCalled();

    vi.stubEnv("APP_ORIGIN", "not-a-valid-origin");
    const badOriginEnvRes = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(badOriginEnvRes.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("V8: wrong or missing Content-Type returns 415 unsupported_media_type and writes nothing", async () => {
    for (const contentType of [
      "text/plain",
      "application/x-www-form-urlencoded",
      null,
      "application/json; charset=latin1",
    ]) {
      const fake = setupFakeSupabase();
      const { stream, wasRead } = createThrowingBodyStream();
      const headers = new Headers({ origin: TEST_APP_ORIGIN });
      if (contentType !== null) headers.set("content-type", contentType);

      const req = new Request(URL_TARGET, {
        method: "POST",
        headers,
        body: stream,
        duplex: "half",
      } as RequestInit);

      const res = await POST(req);
      expect(res.status, String(contentType)).toBe(415);
      await expect(res.json()).resolves.toEqual({ error: "unsupported_media_type" });
      expectApiHeaders(res);
      expect(wasRead(), String(contentType)).toBe(false);
      expect(fake.fromMock, String(contentType)).not.toHaveBeenCalled();
    }
  });

  it("V9: 1025-byte body returns 413, malformed JSON returns 400 invalid_json, and I2 cases return 400 with nothing written", async () => {
    // 1. 1025-byte declared Content-Length -> 413 without reading stream
    const fake1 = setupFakeSupabase();
    const { stream: throwingStream, wasRead } = createThrowingBodyStream();
    const clReq = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        origin: TEST_APP_ORIGIN,
        "content-type": "application/json",
        "content-length": "1025",
      },
      body: throwingStream,
      duplex: "half",
    } as RequestInit);
    const clRes = await POST(clReq);
    expect(clRes.status).toBe(413);
    await expect(clRes.json()).resolves.toEqual({ error: "payload_too_large" });
    expect(wasRead()).toBe(false);
    expect(fake1.fromMock).not.toHaveBeenCalled();
    expectApiHeaders(clRes);

    // 2. 1025-byte streamed body with no Content-Length -> 413
    const fake2 = setupFakeSupabase();
    const streamed = createChunkedBodyStream([
      new Uint8Array(600).fill(0x20),
      new Uint8Array(425).fill(0x20),
    ]);
    const streamReq = new Request(URL_TARGET, {
      method: "POST",
      headers: {
        origin: TEST_APP_ORIGIN,
        "content-type": "application/json",
      },
      body: streamed.stream,
      duplex: "half",
    } as RequestInit);
    const streamRes = await POST(streamReq);
    expect(streamRes.status).toBe(413);
    await expect(streamRes.json()).resolves.toEqual({ error: "payload_too_large" });
    expect(fake2.fromMock).not.toHaveBeenCalled();

    // 3. Malformed JSON -> 400 invalid_json
    for (const raw of ["{", "", '{"date":']) {
      const fake = setupFakeSupabase();
      const res = await POST(postVote(raw));
      expect(res.status, raw).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_json" });
      expect(fake.fromMock).not.toHaveBeenCalled();
    }

    // 4. Non-object top-level JSON values -> 400 (readJsonBody returns invalid_json)
    for (const raw of ["[]", '"more"', "42", "null"]) {
      const fake = setupFakeSupabase();
      const res = await POST(postVote(raw));
      expect(res.status, raw).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(["invalid_json", "invalid_input"]).toContain(body.error);
      expect(fake.fromMock).not.toHaveBeenCalled();
    }

    // 5. Object-shaped I2 cases -> 400 invalid_input
    const badObjects: ReadonlyArray<string> = [
      '{"date":"2026-11-24","slot":"evening","storyKey":"apple-ai-agent"}',
      '{"date":"2026-11-24","slot":"evening","storyKey":"apple-ai-agent","vote":"more","__proto__":{"a":1}}',
      '{"date":"2026-11-24","slot":"evening","storyKey":"apple-ai-agent","vote":"more","constructor":"x"}',
      '{"date":"2026-11-24","slot":"evening","storyKey":"apple-ai-agent","vote":"MORE"}',
      '{"date":"2026-11-24","slot":"noon","storyKey":"apple-ai-agent","vote":"more"}',
      '{"date":"2026-02-30","slot":"evening","storyKey":"apple-ai-agent","vote":"more"}',
      '{"date":"2026-11-24","slot":"evening","storyKey":"s1\' OR \'1\'=\'1","vote":"more"}',
      '{"date":"2026-11-24","slot":"evening","storyKey":"<script>","vote":"more"}',
    ];

    for (const raw of badObjects) {
      const fake = setupFakeSupabase();
      const res = await POST(postVote(raw));
      expect(res.status, raw).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_input" });
      expect(fake.fromMock, raw).not.toHaveBeenCalled();
    }
  });

  it("V10: edition lookup filters by the requested date and slot", async () => {
    for (const slot of ["morning", "evening"] as const) {
      const fake = setupFakeSupabase();
      const res = await POST(postVote({
        date: "2026-11-25",
        slot,
        storyKey: "apple-ai-agent",
        vote: "more",
      }));
      expect(res.status).toBe(200);
      expect(fake.editionEqCalls).toContainEqual(["date", "2026-11-25"]);
      expect(fake.editionEqCalls).toContainEqual(["slot", slot]);
    }
  });

  it("V10: missing edition or storyKey not in that edition returns 404 not_found with nothing written", async () => {
    const fakeNoEdition = setupFakeSupabase({
      editionResult: { data: null, error: null },
    });
    const resNoEdition = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(resNoEdition.status).toBe(404);
    await expect(resNoEdition.json()).resolves.toEqual({ error: "not_found" });
    expectApiHeaders(resNoEdition);
    expect(fakeNoEdition.upsertCalls).toHaveLength(0);
    expect(fakeNoEdition.deleteCalls).toHaveLength(0);

    const fakeNoStory = setupFakeSupabase();
    const resNoStory = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "story-not-in-this-edition",
        vote: "more",
      }),
    );
    expect(resNoStory.status).toBe(404);
    await expect(resNoStory.json()).resolves.toEqual({ error: "not_found" });
    expectApiHeaders(resNoStory);
    expect(fakeNoStory.upsertCalls).toHaveLength(0);
    expect(fakeNoStory.deleteCalls).toHaveLength(0);
  });

  it("V11: client-supplied section or context fields are rejected with 400 and never stored", async () => {
    const extraPayloads = [
      { date: "2026-11-24", slot: "evening", storyKey: "apple-ai-agent", vote: "more", section: "front" },
      { date: "2026-11-24", slot: "evening", storyKey: "apple-ai-agent", vote: "more", section_key: "front" },
      { date: "2026-11-24", slot: "evening", storyKey: "apple-ai-agent", vote: "more", headline: "Forged headline" },
      { date: "2026-11-24", slot: "evening", storyKey: "apple-ai-agent", vote: "more", handles: ["@forged"] },
      { date: "2026-11-24", slot: "evening", storyKey: "apple-ai-agent", vote: "more", user_id: "22222222-2222-4222-8222-222222222222" },
    ];

    for (const payload of extraPayloads) {
      const fake = setupFakeSupabase();
      const res = await POST(postVote(payload));
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({ error: "invalid_input" });
      expect(fake.fromMock).not.toHaveBeenCalled();
    }
  });

  it("V12: DB error on write returns 500 server_error with no DB message, email, IDs, cookie, or body in response or logs", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const dbCanary = "db-constraint-secret-detail-9944";
    const cookieCanary = "sb-session-cookie-canary-8811";
    // Sentinel text a real DB error could carry: a connection URL and a token.
    // Joined at runtime so the repo hygiene scan (AT-24) never sees a URL-with-password literal;
    // the value is a fake URL with user sentinel-user, password sentinel-pass, host sentinel-host.
    const sentinelDbUrl = ["postgres://sentinel-user", "sentinel-pass@sentinel-host/db"].join(":");
    const sentinelToken = "sentinel-token-3c9e1a7b5d2f4e6081a3c5e7f9b1d3e5";
    const sentinelDetail = `${dbCanary} url=${sentinelDbUrl} token=${sentinelToken}`;

    for (const scenario of [
      {
        label: "upsert returns error",
        vote: "more" as const,
        setup: {
          writeError: {
            message: `${sentinelDetail} user=${MATT_USER_ID} email=${ALLOWED_EMAIL}`,
          },
        },
      },
      {
        label: "upsert throws exception",
        vote: "more" as const,
        setup: { writeThrows: new Error(`${sentinelDetail} edition=${EDITION_ID}`) },
      },
      {
        label: "delete returns error",
        vote: "none" as const,
        setup: { writeError: { message: `${sentinelDetail} user=${MATT_USER_ID}` } },
      },
      {
        label: "delete throws exception",
        vote: "none" as const,
        setup: { writeThrows: new Error(`${sentinelDetail} edition=${EDITION_ID}`) },
      },
    ]) {
      errorSpy.mockClear();
      warnSpy.mockClear();
      infoSpy.mockClear();
      logSpy.mockClear();

      setupFakeSupabase(scenario.setup);
      const res = await POST(
        postVote(
          {
            date: "2026-11-24",
            slot: "evening",
            storyKey: "apple-ai-agent",
            vote: scenario.vote,
          },
          { extraHeaders: { cookie: `sb-auth=${cookieCanary}` } },
        ),
      );

      expect(res.status, scenario.label).toBe(500);
      expectApiHeaders(res);
      const bodyText = await res.text();
      expect(JSON.parse(bodyText), scenario.label).toEqual({ error: "server_error" });

      const loggedArgs = [errorSpy, warnSpy, infoSpy, logSpy].flatMap((spy) =>
        spy.mock.calls.flat(),
      );
      // The only console output, across error/warn/info/log, is the fixed code, once.
      expect(loggedArgs, `${scenario.label} logs`).toEqual(["taste_vote_store_error"]);
      expect(errorSpy.mock.calls, `${scenario.label} logs`).toEqual([["taste_vote_store_error"]]);
      // Never the error (object or thrown).
      const errorObject = "writeThrows" in scenario.setup
        ? scenario.setup.writeThrows
        : scenario.setup.writeError;
      expect(loggedArgs, `${scenario.label} logs`).not.toContain(errorObject);
      expect(
        loggedArgs.some((arg) => arg instanceof Error),
        `${scenario.label} logs an Error`,
      ).toBe(false);
      const allLogged = loggedArgs.map(serializeLogArg).join(" ");

      for (const sensitive of [
        dbCanary,
        sentinelDbUrl,
        sentinelToken,
        "sentinel",
        ALLOWED_EMAIL,
        MATT_USER_ID,
        EDITION_ID,
        cookieCanary,
        "apple-ai-agent",
      ]) {
        expect(bodyText, `${scenario.label} body`).not.toContain(sensitive);
        expect(allLogged, `${scenario.label} logs`).not.toContain(sensitive);
      }
    }
  });

  it("V12 (editions read): a failed edition lookup returns the fixed 500 body, writes nothing, and logs only the fixed code", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const dbCanary = "editions-read-secret-detail-5521";
    const cookieCanary = "sb-session-cookie-canary-3307";
    // Joined at runtime so the repo hygiene scan (AT-24) never sees a URL-with-password literal.
    const sentinelDbUrl = ["postgres://sentinel-user", "sentinel-pass@sentinel-host/db"].join(":");
    const sentinelDetail = `${dbCanary} url=${sentinelDbUrl} user=${MATT_USER_ID} email=${ALLOWED_EMAIL}`;

    for (const scenario of [
      {
        label: "editions read returns error",
        setup: { editionResult: { data: null, error: { message: sentinelDetail } } },
      },
      {
        label: "editions read throws exception",
        setup: { editionThrows: new Error(sentinelDetail) },
      },
    ]) {
      errorSpy.mockClear();
      warnSpy.mockClear();
      infoSpy.mockClear();
      logSpy.mockClear();

      const fake = setupFakeSupabase(scenario.setup);
      const res = await POST(
        postVote(
          {
            date: "2026-11-24",
            slot: "evening",
            storyKey: "apple-ai-agent",
            vote: "more",
          },
          { extraHeaders: { cookie: `sb-auth=${cookieCanary}` } },
        ),
      );

      expect(res.status, scenario.label).toBe(500);
      expectApiHeaders(res);
      const bodyText = await res.text();
      expect(JSON.parse(bodyText), scenario.label).toEqual({ error: "server_error" });

      // The lookup failed, so nothing is written.
      expect(fake.fromCalls, scenario.label).toEqual(["editions"]);
      expect(fake.upsertCalls, scenario.label).toHaveLength(0);
      expect(fake.deleteCalls, scenario.label).toHaveLength(0);

      // The route logs the same fixed code as a write failure, and nothing else.
      const loggedArgs = [errorSpy, warnSpy, infoSpy, logSpy].flatMap((spy) =>
        spy.mock.calls.flat(),
      );
      expect(loggedArgs, `${scenario.label} logs`).toEqual(["taste_vote_store_error"]);
      expect(errorSpy.mock.calls, `${scenario.label} logs`).toEqual([["taste_vote_store_error"]]);

      const allLogged = loggedArgs.map(serializeLogArg).join(" ");
      for (const sensitive of [
        dbCanary,
        sentinelDbUrl,
        "sentinel",
        ALLOWED_EMAIL,
        MATT_USER_ID,
        cookieCanary,
        "apple-ai-agent",
      ]) {
        expect(bodyText, `${scenario.label} body`).not.toContain(sensitive);
        expect(allLogged, `${scenario.label} logs`).not.toContain(sensitive);
      }
    }
  });

  it("V13: GET/PUT/PATCH/OPTIONS/HEAD return 405 with Allow: POST, DELETE and never read the body", async () => {
    const methods = [
      { method: "GET", fn: GET },
      { method: "PUT", fn: PUT },
      { method: "PATCH", fn: PATCH },
      { method: "OPTIONS", fn: OPTIONS },
    ] as const;

    for (const { method, fn } of methods) {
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
      expect(res.headers.get("allow"), method).toBe("POST, DELETE");
      expect(wasRead(), method).toBe(false);
      expect(req.bodyUsed, method).toBe(false);
      expect(createClientMock, method).not.toHaveBeenCalled();
      expectApiHeaders(res);
      await expect(res.json()).resolves.toEqual({ error: "method_not_allowed" });
    }

    const headRes = await HEAD(new NextRequest(URL_TARGET, { method: "HEAD" }));
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("POST, DELETE");
    expectApiHeaders(headRes);
  });

  it("V14: attaches Cache-Control: no-store, API_CSP, and security headers to every response status", async () => {
    setupFakeSupabase();
    const r200 = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(r200.status).toBe(200);
    expectApiHeaders(r200);

    const r400 = await POST(postVote("{"));
    expect(r400.status).toBe(400);
    expectApiHeaders(r400);

    const r403 = await POST(postVote({}, { origin: "https://evil.example" }));
    expect(r403.status).toBe(403);
    expectApiHeaders(r403);

    const r404 = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "absent-story",
        vote: "more",
      }),
    );
    expect(r404.status).toBe(404);
    expectApiHeaders(r404);

    const r405 = await GET(new NextRequest(URL_TARGET, { method: "GET" }));
    expect(r405.status).toBe(405);
    expectApiHeaders(r405);

    const r415 = await POST(postVote("{}", { contentType: "text/plain" }));
    expect(r415.status).toBe(415);
    expectApiHeaders(r415);

    setupFakeSupabase({ user: null });
    const r401 = await POST(postVote({}));
    expect(r401.status).toBe(401);
    expectApiHeaders(r401);

    setupFakeSupabase({ writeError: { message: "boom" } });
    const r500 = await POST(
      postVote({
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        vote: "more",
      }),
    );
    expect(r500.status).toBe(500);
    expectApiHeaders(r500);
  });
});

describe("POST /api/votes taste cleanup rate limit", () => {
  let clock = 1_000_000;
  const vote = {
    date: "2026-11-24",
    slot: "evening",
    storyKey: "apple-ai-agent",
    vote: "more",
  };
  const ip = { "x-real-ip": "203.0.113.60" };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
    clock = 1_000_000;
    resetVoteRateLimitForTests(() => clock);
    resetPublishRateLimitForTests(() => clock);
    setupFakeSupabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  async function fillVoteWindow(headers = ip) {
    for (let i = 0; i < 60; i++) {
      expect((await POST(postVote(vote, { extraHeaders: headers }))).status).toBe(200);
    }
  }

  it("R1: allows 60 POSTs then answers 429 with Retry-After, no-store and API security headers", async () => {
    await fillVoteWindow();
    const res = await POST(postVote(vote, { extraHeaders: ip }));
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toEqual({ error: "rate_limited" });
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expectApiHeaders(res);
  });

  it("R2: limited POST skips Origin, identity, content type, body and all Supabase calls", async () => {
    await fillVoteWindow();
    const fake = setupFakeSupabase();
    createClientMock.mockClear();
    const gate = vi.spyOn(mattApi, "requireMattApi");
    for (const origin of [null, "https://evil.example", TEST_APP_ORIGIN]) {
      const { stream, wasRead } = createThrowingBodyStream();
      const headers = new Headers(ip);
      if (origin !== null) headers.set("origin", origin);
      const req = new Request(URL_TARGET, {
        method: "POST", headers, body: stream, duplex: "half",
      } as RequestInit);
      const res = await POST(req);
      expect(res.status, String(origin)).toBe(429);
      await expect(res.json()).resolves.toEqual({ error: "rate_limited" });
      expect(wasRead()).toBe(false);
      expect(req.bodyUsed).toBe(false);
      expect(gate).not.toHaveBeenCalled();
      expect(createClientMock).not.toHaveBeenCalled();
      expect(fake.getUser).not.toHaveBeenCalled();
      expect(fake.getSession).not.toHaveBeenCalled();
      expect(fake.fromMock).not.toHaveBeenCalled();
    }
  });

  it("R3: response Retry-After rounds up to whole seconds and resets at 60000 ms", async () => {
    await fillVoteWindow();
    clock += 1_001;
    const partial = await POST(postVote(vote, { extraHeaders: ip }));
    expect(partial.status).toBe(429);
    expect(partial.headers.get("retry-after")).toBe("59");
    clock = 1_059_999;
    const last = await POST(postVote(vote, { extraHeaders: ip }));
    expect(last.status).toBe(429);
    expect(last.headers.get("retry-after")).toBe("1");
    clock++;
    expect((await POST(postVote(vote, { extraHeaders: ip }))).status).toBe(200);
  });

  it("R4: isolates IPs, prefers x-real-ip and otherwise uses the first forwarded IP", async () => {
    await fillVoteWindow();
    expect((await POST(postVote(vote, { extraHeaders: {
      ...ip, "x-forwarded-for": "198.51.100.2",
    } }))).status).toBe(429);
    expect((await POST(postVote(vote, { extraHeaders: {
      "x-real-ip": "203.0.113.61", "x-forwarded-for": ip["x-real-ip"],
    } }))).status).toBe(200);
    const forwarded = { "x-real-ip": "", "x-forwarded-for": " 198.51.100.2 , 198.51.100.3" };
    await fillVoteWindow(forwarded);
    expect((await POST(postVote(vote, { extraHeaders: {
      "x-forwarded-for": "198.51.100.2, 198.51.100.99",
    } }))).status).toBe(429);
    expect((await POST(postVote(vote, { extraHeaders: {
      "x-forwarded-for": "198.51.100.3, 198.51.100.2",
    } }))).status).toBe(200);
  });

  it("R5: vote and publish POSTs never consume each other's budget", async () => {
    const { POST: publishPost } = await import("@/app/api/editions/route");
    const { setEditionStoreForTests } = await import("@/lib/publish/store");
    const { FakeEditionStore } = await import("./fake-edition-store");
    const { buildValidEdition, TEST_PUBLISH_TOKEN } = await import("./publish-fixtures");
    vi.stubEnv("CAUGHTUP_PUBLISH_TOKEN", TEST_PUBLISH_TOKEN);
    setEditionStoreForTests(new FakeEditionStore());
    const publish = (headers: Record<string, string>) => publishPost(new Request(
      `${TEST_APP_ORIGIN}/api/editions`, {
        method: "POST",
        headers: { ...headers, authorization: `Bearer ${TEST_PUBLISH_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify(buildValidEdition()),
      },
    ));
    try {
      await fillVoteWindow();
      expect((await POST(postVote(vote, { extraHeaders: ip }))).status).toBe(429);
      expect((await publish(ip)).status).toBe(201);
      const otherIp = { "x-real-ip": "203.0.113.62" };
      for (let i = 0; i < 10; i++) expect((await publish(otherIp)).status).toBe(200);
      expect((await publish(otherIp)).status).toBe(429);
      expect((await POST(postVote(vote, { extraHeaders: otherIp }))).status).toBe(200);
    } finally {
      setEditionStoreForTests(null);
    }
  });

  it.each([401, 403, 400, 413])("R6: every POST counts including %i responses", async (status) => {
    if (status === 401) setupFakeSupabase({ user: null });
    if (status === 403) setupFakeSupabase({ user: { id: "other-user", email: "other@example.com" } });
    for (let i = 0; i < 60; i++) {
      const res = await POST(postVote(status === 400 ? {} : vote, {
        extraHeaders: { ...ip, ...(status === 413 ? { "content-length": "1025" } : {}) },
      }));
      expect(res.status).toBe(status);
    }
    const res = await POST(postVote(vote, { extraHeaders: ip }));
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toEqual({ error: "rate_limited" });
  });

  it("R6: GET, PUT, PATCH, OPTIONS and HEAD return 405 without using the POST budget", async () => {
    for (let i = 0; i < 61; i++) {
      for (const [method, handler] of [
        ["GET", GET], ["PUT", PUT], ["PATCH", PATCH], ["OPTIONS", OPTIONS], ["HEAD", HEAD],
      ] as const) {
        const res = await handler(new Request(URL_TARGET, { method, headers: ip }));
        expect(res.status, method).toBe(405);
        expect(res.headers.get("allow"), method).toBe("POST, DELETE");
      }
    }
    expect(createClientMock).not.toHaveBeenCalled();
    await fillVoteWindow();
    expect((await POST(postVote(vote, { extraHeaders: ip }))).status).toBe(429);
  });
});
