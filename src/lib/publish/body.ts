/*
 * Content-type and size-capped JSON body reading for POST /api/editions
 * (spec A.2-A.4). Runs only after auth has passed. The body stream is never
 * touched until the content type and Content-Length checks pass, and it is
 * read with a running byte cap so a missing or lying Content-Length cannot
 * make the server buffer more than MAX_BODY_BYTES (+ one chunk).
 */

export const MAX_BODY_BYTES = 131_072;

export type ReadJsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 415; error: "unsupported_media_type" }
  | { ok: false; status: 413; error: "payload_too_large" }
  | { ok: false; status: 400; error: "invalid_json" };

const UNSUPPORTED = {
  ok: false,
  status: 415,
  error: "unsupported_media_type",
} as const;
const TOO_LARGE = { ok: false, status: 413, error: "payload_too_large" } as const;
const INVALID_JSON = { ok: false, status: 400, error: "invalid_json" } as const;

/** `application/json`, optionally with the single parameter `charset=utf-8`. */
export function isJsonContentType(
  contentType: string | null | undefined,
): boolean {
  if (typeof contentType !== "string") return false;

  const parts = contentType.split(";").map((part) => part.trim().toLowerCase());
  if (parts[0] !== "application/json") return false;
  if (parts.length === 1) return true;
  if (parts.length !== 2) return false;

  const param = parts[1]!.split("=").map((piece) => piece.trim());
  return param.length === 2 && param[0] === "charset" && param[1] === "utf-8";
}

/** True when Content-Length is present and is not a byte count <= maxBytes. */
function declaredLengthTooLarge(header: string | null, maxBytes: number): boolean {
  if (header === null) return false;
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) return true;
  return Number(trimmed) > maxBytes;
}

async function readCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<ReadJsonBodyResult> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return UNSUPPORTED;
  }

  if (declaredLengthTooLarge(request.headers.get("content-length"), maxBytes)) {
    return TOO_LARGE;
  }

  if (request.body === null) return INVALID_JSON;

  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(request.body, maxBytes);
  } catch {
    return INVALID_JSON;
  }
  if (bytes === null) return TOO_LARGE;
  if (bytes.byteLength === 0) return INVALID_JSON;

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return INVALID_JSON;
  }

  return isPlainObject(parsed) ? { ok: true, value: parsed } : INVALID_JSON;
}
