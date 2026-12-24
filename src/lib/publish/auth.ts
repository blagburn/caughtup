import crypto from "node:crypto";

/*
 * Bearer-token check for POST /api/editions (spec A.1).
 *
 * Fails closed when the server token is missing, short, or contains
 * whitespace. The presented and expected tokens are hashed to fixed-length
 * SHA-256 digests and compared with crypto.timingSafeEqual, so the comparison
 * takes the same time whatever the presented token's length or content. The
 * digest comparison always runs exactly once, even when the header is
 * malformed or the server token is unusable.
 */

export const MIN_PUBLISH_TOKEN_LENGTH = 64;

/** `<scheme> <credentials>`: one ASCII space, no whitespace in the token. */
const AUTHORIZATION_SHAPE = /^([A-Za-z]+) (\S+)$/;

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function parseBearerToken(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  const match = AUTHORIZATION_SHAPE.exec(header);
  if (!match) return null;
  const [, scheme, credentials] = match;
  if (scheme!.toLowerCase() !== "bearer") return null;
  return credentials!;
}

function usableServerToken(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  if (value.length < MIN_PUBLISH_TOKEN_LENGTH) return null;
  if (/\s/.test(value)) return null;
  return value;
}

export function verifyPublishAuth(
  authorizationHeader: string | null | undefined,
  expectedToken: string | undefined,
): boolean {
  const presented = parseBearerToken(authorizationHeader);
  const expected = usableServerToken(expectedToken);

  const digestsMatch = crypto.timingSafeEqual(
    sha256(presented ?? ""),
    sha256(expected ?? ""),
  );

  return presented !== null && expected !== null && digestsMatch;
}
