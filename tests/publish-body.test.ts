import { describe, expect, it } from "vitest";
import {
  isJsonContentType,
  MAX_BODY_BYTES,
  readJsonBody,
} from "@/lib/publish/body";
import {
  createChunkedBodyStream,
  createThrowingBodyStream,
} from "./publish-fixtures";

const TARGET = "https://your-app.example.com/api/editions";

describe("isJsonContentType (spec A.2, AT-4)", () => {
  it("accepts application/json and optional charset=utf-8 case-insensitively", () => {
    for (const ct of [
      "application/json",
      "Application/JSON",
      "application/json; charset=utf-8",
      "Application/JSON; charset=UTF-8",
      "application/json;charset=utf-8",
      "  application/json ; charset=utf-8  ",
    ]) {
      expect(isJsonContentType(ct), ct).toBe(true);
    }
  });

  it("rejects missing, non-JSON, non-UTF-8 charset, and extra-parameter media types (AT-4)", () => {
    for (const ct of [
      null,
      undefined,
      "",
      "   ",
      "text/plain",
      "text/json",
      "application/ld+json",
      "application/problem+json",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=----abc",
      "application/json; charset=latin1",
      "application/json; charset=iso-8859-1",
      "application/json; charset=utf-16",
      "application/json; charset=utf-8; extra=1",
      "application/json; version=1",
      "application/json, text/plain",
    ]) {
      expect(isJsonContentType(ct), String(ct)).toBe(false);
    }
  });
});

describe("readJsonBody (spec A.2–A.4, AT-4, AT-5, AT-6)", () => {
  it("exposes MAX_BODY_BYTES = 131072 (128 KiB)", () => {
    expect(MAX_BODY_BYTES).toBe(131_072);
  });

  it("returns 415 without touching the body stream when Content-Type is wrong or missing (AT-4)", async () => {
    const { stream, wasRead } = createThrowingBodyStream();
    const req = new Request(TARGET, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: stream,
      duplex: "half",
    } as RequestInit);

    const result = await readJsonBody(req);
    expect(result).toEqual({
      ok: false,
      status: 415,
      error: "unsupported_media_type",
    });
    expect(wasRead()).toBe(false);
    expect(req.bodyUsed).toBe(false);
  });

  it("returns 413 without reading the body when Content-Length > 131072 (AT-5)", async () => {
    const { stream, wasRead } = createThrowingBodyStream();
    const req = new Request(TARGET, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "131073",
      },
      body: stream,
      duplex: "half",
    } as RequestInit);

    const result = await readJsonBody(req);
    expect(result).toEqual({
      ok: false,
      status: 413,
      error: "payload_too_large",
    });
    expect(wasRead()).toBe(false);
    expect(req.bodyUsed).toBe(false);
  });

  it("aborts a streamed body exceeding 131072 bytes when Content-Length is absent or lying small (AT-5)", async () => {
    const chunk70k = new Uint8Array(70_000).fill(0x20);
    // 3 chunks = 210,000 bytes; crossing 131,072 happens on chunk 2 (140,000 > 131,072),
    // so chunk 3 must never be pulled.
    const noLength = createChunkedBodyStream([chunk70k, chunk70k, chunk70k]);
    const reqNoLength = new Request(TARGET, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: noLength.stream,
      duplex: "half",
    } as RequestInit);

    await expect(readJsonBody(reqNoLength)).resolves.toEqual({
      ok: false,
      status: 413,
      error: "payload_too_large",
    });
    expect(noLength.chunksPulled()).toBe(2);

    // Lying small Content-Length: 10 with 131,073 streamed bytes
    const partA = new Uint8Array(100_000).fill(0x20);
    const partB = new Uint8Array(31_073).fill(0x20);
    const lying = createChunkedBodyStream([partA, partB]);
    const reqLying = new Request(TARGET, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "10",
      },
      body: lying.stream,
      duplex: "half",
    } as RequestInit);

    await expect(readJsonBody(reqLying)).resolves.toEqual({
      ok: false,
      status: 413,
      error: "payload_too_large",
    });
  });

  it("accepts a JSON object of exactly 131072 bytes (boundary check against >= off-by-one)", async () => {
    const prefix = '{"pad":"';
    const suffix = '"}';
    const padLen = MAX_BODY_BYTES - prefix.length - suffix.length;
    const exactBody = `${prefix}${"x".repeat(padLen)}${suffix}`;
    expect(Buffer.byteLength(exactBody, "utf8")).toBe(MAX_BODY_BYTES);

    const req = new Request(TARGET, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_BODY_BYTES),
      },
      body: exactBody,
    });

    const result = await readJsonBody(req);
    expect(result.ok).toBe(true);
  });

  it("returns 400 invalid_json for empty body, truncated JSON, invalid UTF-8 bytes, arrays, null, and primitives (AT-6)", async () => {
    // Empty body (no body)
    const emptyReq = new Request(TARGET, {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    await expect(readJsonBody(emptyReq)).resolves.toEqual({
      ok: false,
      status: 400,
      error: "invalid_json",
    });

    // Truncated JSON, top-level array, null, primitives, whitespace
    for (const raw of ["", "   \n ", "{", "[]", "[1,2]", "null", "true", "42", '"str"']) {
      const req = new Request(TARGET, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw,
      });
      await expect(readJsonBody(req), raw).resolves.toEqual({
        ok: false,
        status: 400,
        error: "invalid_json",
      });
    }

    // Invalid UTF-8 inside an otherwise syntactically valid JSON object `{"a":"<0xff><0xfe>"}`
    // (non-fatal TextDecoder would turn 0xff 0xfe into U+FFFD and succeed JSON.parse!)
    const badUtf8 = new Uint8Array([
      0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d,
    ]);
    const badUtf8Req = new Request(TARGET, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: badUtf8,
    });
    await expect(readJsonBody(badUtf8Req)).resolves.toEqual({
      ok: false,
      status: 400,
      error: "invalid_json",
    });
  });
});
