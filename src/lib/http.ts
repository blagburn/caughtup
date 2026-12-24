import { NextResponse } from "next/server";
import { API_CSP } from "@/lib/csp";
import { SECURITY_HEADERS } from "@/lib/security-headers";

export { NOINDEX, SECURITY_HEADERS } from "@/lib/security-headers";

/**
 * Sets the base security headers plus exactly one Content-Security-Policy.
 * The default (API_CSP) suits JSON and bodiless redirects; middleware passes
 * the per-request nonce policy for pages.
 */
export function withSecurityHeaders<T extends Response>(res: T, csp: string = API_CSP): T {
  for (const { key, value } of SECURITY_HEADERS) {
    res.headers.set(key, value);
  }
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

/**
 * Parses APP_ORIGIN. Returns the bare origin (no trailing slash) only for an
 * http(s) URL with no credentials, path, query, or fragment; otherwise null.
 */
export function parseAppOrigin(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;

  return url.origin;
}

/**
 * Absolute URL on APP_ORIGIN when it is valid, otherwise a relative path.
 * Never derived from Host / X-Forwarded-Host / Origin request headers.
 */
export function appUrl(path: string, appOrigin = process.env.APP_ORIGIN): string {
  const origin = parseAppOrigin(appOrigin);
  return origin ? `${origin}${path}` : path;
}

/** Redirect with an exact Location value (absolute or relative). */
export function redirectTo(location: string, status = 307): NextResponse {
  return withSecurityHeaders(
    new NextResponse(null, { status, headers: { Location: location } }),
  );
}

export function unauthorizedJson(): NextResponse {
  return withSecurityHeaders(
    NextResponse.json({ error: "unauthorized" }, { status: 401 }),
  );
}
