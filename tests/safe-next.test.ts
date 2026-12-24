import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-next";

describe("safeNextPath", () => {
  it("defaults to /archive when raw is missing, null, undefined, or empty", () => {
    expect(safeNextPath(undefined)).toBe("/archive");
    expect(safeNextPath(null)).toBe("/archive");
    expect(safeNextPath("")).toBe("/archive");
  });

  it("allows valid same-origin relative paths starting with a single /", () => {
    expect(safeNextPath("/archive")).toBe("/archive");
    expect(safeNextPath("/e/2026-11-20/morning")).toBe("/e/2026-11-20/morning");
    expect(safeNextPath("/archive?x=1")).toBe("/archive?x=1");
    expect(safeNextPath("/")).toBe("/");
  });

  it("rejects every open-redirect vector from spec AT-3 verbatim into /archive", () => {
    const vectors: readonly string[] = [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "javascript:alert(1)",
      "/%2F%2Fevil.com",
    ];
    for (const raw of vectors) {
      expect(safeNextPath(raw)).toBe("/archive");
    }
  });

  it("rejects percent-encoded slashes/backslashes, schemes, control chars, and malformed encodings", () => {
    const extraVectors: readonly string[] = [
      "/%2fevil.com",
      "/%5Cevil.com",
      "/%5cevil.com",
      "http://your-app.example.com/archive",
      "data:text/html,<script>alert(1)</script>",
      "archive",
      "/archive\r\nSet-Cookie: session=evil",
      "/archive\nLocation: https://evil.com",
      "/archive\t/evil",
      "/%0d%0aSet-Cookie:evil=1",
      "/foo\\bar",
      "/%E0%A4%A",
    ];
    for (const raw of extraVectors) {
      expect(safeNextPath(raw)).toBe("/archive");
    }
  });
  it("rejects raw values that are not printable ASCII and decoded values with non-ASCII or C1 controls (S2)", () => {
    const vectors: readonly string[] = [
      "/%E2%9C%93", // decodes to U+2713
      "/\u0085x", // raw C1 control (NEL)
      "/%C2%85x", // decodes to C1 control (NEL)
      "/%C2%9Bx", // decodes to C1 control (CSI)
      "/café", // raw non-ASCII
      "/caf%C3%A9", // decodes to non-ASCII
      "/ archive", // raw line separator
      "/archive x", // raw space
      "/archive ", // raw no-break space
      "/%7F", // decodes to DEL
    ];
    for (const raw of vectors) {
      expect(safeNextPath(raw)).toBe("/archive");
    }
  });

  it("rejects dot segments that resolve to a protocol-relative path (S2)", () => {
    const vectors: readonly string[] = [
      "/.//evil.com",
      "/..//evil.com",
      "/a/..//evil.com",
      "/%2e//evil.com",
      "/%2e%2e//evil.com",
      "/%2E%2E//evil.com",
      "/./%2fevil.com",
    ];
    for (const raw of vectors) {
      expect(safeNextPath(raw)).toBe("/archive");
    }
  });

  it("rejects a leading // even when it resolves back onto the probe origin (kills the '//' guard mutant)", () => {
    // With only the explicit startsWith("//") check removed, these pass every
    // other check: they parse onto the probe origin with a plain path.
    expect(safeNextPath("//caughtup.invalid/archive")).toBe("/archive");
    expect(safeNextPath("//caughtup.invalid")).toBe("/archive");
    expect(safeNextPath("//caughtup.invalid/e/2026-11-20/morning")).toBe("/archive");
  });

  it("still honors ordinary printable-ASCII paths, queries, fragments, and encoded ASCII (S2)", () => {
    for (const raw of [
      "/archive#top",
      "/archive?x=1&y=2",
      "/e/2026-11-20/evening",
      "/archive%3Fx",
      "/e/2026-11-20/./morning",
    ]) {
      expect(safeNextPath(raw)).toBe(raw);
    }
  });
});
