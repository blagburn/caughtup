/*
 * Content-Security-Policy values (spec E). Dependency-free and runtime-neutral
 * (Web Crypto only) so middleware and next.config.ts can both import it.
 *
 * - Pages: per-request nonce + 'strict-dynamic'; set by middleware on the
 *   response and forwarded on the request so Next stamps its scripts.
 * - /api/*: nothing may load.
 * - Static files that skip middleware: the same lock-down, from next.config.
 */

export const API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const STATIC_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const NONCE_BYTES = 16;

/** 16 cryptographically random bytes, base64-encoded. */
export function generateNonce(): string {
  const bytes = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function buildPageCsp(
  nonce: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  // React dev tooling needs eval; never in production.
  const devEval = nodeEnv === "development" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devEval}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://pbs.twimg.com",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}
