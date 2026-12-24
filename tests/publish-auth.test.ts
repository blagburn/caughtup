import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_PUBLISH_TOKEN_LENGTH, verifyPublishAuth } from "@/lib/publish/auth";
import { TEST_PUBLISH_TOKEN } from "./publish-fixtures";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUTH_SOURCE_PATH = path.join(REPO_ROOT, "src", "lib", "publish", "auth.ts");

describe("verifyPublishAuth (spec A.1, AT-1, AT-2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes MIN_PUBLISH_TOKEN_LENGTH = 64 and accepts exact 64-char and longer tokens across Bearer casing (AT-1)", () => {
    expect(MIN_PUBLISH_TOKEN_LENGTH).toBe(64);

    const exact64 = `tok-${"b".repeat(60)}`;
    expect(exact64.length).toBe(64);

    expect(verifyPublishAuth(`Bearer ${exact64}`, exact64)).toBe(true);
    expect(verifyPublishAuth(`bearer ${TEST_PUBLISH_TOKEN}`, TEST_PUBLISH_TOKEN)).toBe(true);
    expect(verifyPublishAuth(`BEARER ${TEST_PUBLISH_TOKEN}`, TEST_PUBLISH_TOKEN)).toBe(true);
    expect(verifyPublishAuth(`BeArEr ${TEST_PUBLISH_TOKEN}`, TEST_PUBLISH_TOKEN)).toBe(true);
  });

  it("rejects every malformed header, wrong token, and short/missing server token from AT-1", () => {
    const sameLengthWrong = `test-token-${"b".repeat(60)}`;
    expect(sameLengthWrong.length).toBe(TEST_PUBLISH_TOKEN.length);

    const badHeaders: ReadonlyArray<string | null | undefined> = [
      undefined,
      null,
      "",
      "Basic dXNlcjpwYXNz",
      "Basic x",
      "Bearer",
      "Bearer ",
      `Bearer  ${TEST_PUBLISH_TOKEN}`, // two spaces
      `Bearer\t${TEST_PUBLISH_TOKEN}`, // tab instead of space
      ` Bearer ${TEST_PUBLISH_TOKEN}`, // leading space
      `Bearer ${TEST_PUBLISH_TOKEN} `, // trailing space
      "Bearer wrong-short",
      `Bearer ${sameLengthWrong}`,
      "Bearer tok with-space-inside-" + "a".repeat(20),
      `Token ${TEST_PUBLISH_TOKEN}`,
    ];

    for (const header of badHeaders) {
      expect(verifyPublishAuth(header, TEST_PUBLISH_TOKEN), String(header)).toBe(false);
    }

    const short63 = "k".repeat(63);
    expect(short63.length).toBe(63);
    expect(verifyPublishAuth(`Bearer ${short63}`, short63)).toBe(false);
    expect(verifyPublishAuth(`Bearer ${TEST_PUBLISH_TOKEN}`, undefined)).toBe(false);
    expect(verifyPublishAuth(`Bearer ${TEST_PUBLISH_TOKEN}`, "")).toBe(false);
    expect(verifyPublishAuth("Bearer " + " ".repeat(64), " ".repeat(64))).toBe(false);
  });

  it("calls crypto.timingSafeEqual on equal-length 32-byte SHA-256 digests for short, equal, and long wrong tokens (AT-2)", () => {
    const spy = vi.spyOn(crypto, "timingSafeEqual");

    // 1. Very short wrong token (1 char): must NOT early-return on length
    spy.mockClear();
    expect(verifyPublishAuth("Bearer x", TEST_PUBLISH_TOKEN)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    const [shortA, shortB] = spy.mock.calls[0]!;
    expect(shortA.byteLength).toBe(32);
    expect(shortB.byteLength).toBe(32);

    // 2. Equal-length wrong token
    const equalWrong = `test-token-${"z".repeat(60)}`;
    expect(equalWrong.length).toBe(TEST_PUBLISH_TOKEN.length);
    spy.mockClear();
    expect(verifyPublishAuth(`Bearer ${equalWrong}`, TEST_PUBLISH_TOKEN)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    const [eqA, eqB] = spy.mock.calls[0]!;
    expect(eqA.byteLength).toBe(32);
    expect(eqB.byteLength).toBe(32);

    // 3. Very long wrong token (512 chars): must NOT early-return on length
    spy.mockClear();
    expect(verifyPublishAuth(`Bearer ${"q".repeat(512)}`, TEST_PUBLISH_TOKEN)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    const [longA, longB] = spy.mock.calls[0]!;
    expect(longA.byteLength).toBe(32);
    expect(longB.byteLength).toBe(32);

    // 4. Matching valid token: equal SHA-256 digests
    spy.mockClear();
    expect(verifyPublishAuth(`Bearer ${TEST_PUBLISH_TOKEN}`, TEST_PUBLISH_TOKEN)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    const [okA, okB] = spy.mock.calls[0]!;
    expect(okA.byteLength).toBe(32);
    expect(okB.byteLength).toBe(32);
    expect(Buffer.from(okA.buffer, okA.byteOffset, okA.byteLength)).toEqual(
      crypto.createHash("sha256").update(TEST_PUBLISH_TOKEN, "utf8").digest(),
    );
  });

  it("source of src/lib/publish/auth.ts uses SHA-256 + timingSafeEqual and has no ===/!== token comparison or length early-return (AT-2)", () => {
    const source = readFileSync(AUTH_SOURCE_PATH, "utf8")
      // Strip block and line comments before inspecting expressions.
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

    expect(source).toContain("timingSafeEqual");
    expect(source.toLowerCase()).toContain("sha256");

    // Forbid comparing token identifiers with === / !== / == / != or length equality checks.
    expect(source).not.toMatch(/\bpresented\w*\s*[!=]==?\s*\bexpected\w*/i);
    expect(source).not.toMatch(/\bexpected\w*\s*[!=]==?\s*\bpresented\w*/i);
    expect(source).not.toMatch(/\btoken\s*[!=]==?\s*\bexpected\w*/i);
    expect(source).not.toMatch(/\bexpected\w*\s*[!=]==?\s*\btoken\b/i);
    expect(source).not.toMatch(/\.length\s*[!=]==?\s*\w+\.length/);
  });
});

describe("64-char server token minimum (specs/publish-rate-limit.md B, AT-TL1)", () => {
  it("a 63-char server token fails closed even when the presented token matches; 64 works", () => {
    const t63 = "m".repeat(63);
    const t64 = "m".repeat(64);
    expect(verifyPublishAuth(`Bearer ${t63}`, t63)).toBe(false);
    expect(verifyPublishAuth(`Bearer ${t64}`, t64)).toBe(true);
    expect(verifyPublishAuth(`Bearer ${t63}`, t64)).toBe(false);
  });
});
