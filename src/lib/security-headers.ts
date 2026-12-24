/**
 * Headers applied to every response, via next.config `headers()` and again in
 * middleware and route helpers (spec "Headers / noindex"). Dependency-free so
 * next.config.ts can import it.
 *
 * Content-Security-Policy is deliberately not in this list (slice 2 spec E):
 * middleware sets the per-request nonce CSP on pages and API_CSP on /api/*,
 * route helpers set API_CSP, and next.config adds STATIC_CSP only on the
 * static paths middleware skips, so an HTML response carries exactly one CSP.
 */

export const NOINDEX = "noindex, nofollow, noarchive";

export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=()";

export const STRICT_TRANSPORT_SECURITY = "max-age=63072000; includeSubDomains";

export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Robots-Tag", value: NOINDEX },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
  { key: "Strict-Transport-Security", value: STRICT_TRANSPORT_SECURITY },
];
