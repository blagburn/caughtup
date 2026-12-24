import type { CookieOptionsWithName } from "@supabase/ssr";
import { parseAppOrigin } from "@/lib/http";

/**
 * Attributes for every Supabase auth cookie, shared by the server client and
 * the middleware client so the two can never drift apart.
 *
 * - httpOnly: the app has no browser Supabase client, so page scripts never
 *   need to read the session tokens.
 * - sameSite lax: sent on top-level navigations (the magic-link click) but
 *   not on cross-site subresource or POST requests.
 * - secure: always on in production, whatever APP_ORIGIN says (http,
 *   missing, or invalid); outside production, on exactly when APP_ORIGIN is
 *   https, so local http development can still sign in.
 */
export function authCookieOptions(
  appOrigin: string | undefined = process.env.APP_ORIGIN,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): CookieOptionsWithName {
  const origin = parseAppOrigin(appOrigin);
  const secure =
    nodeEnv === "production" || (origin !== null && origin.startsWith("https:"));

  return { path: "/", httpOnly: true, sameSite: "lax", secure };
}

/**
 * Headers @supabase/ssr asks for on any response that writes auth cookies, so
 * a CDN or proxy never caches one user's session for another.
 */
export const AUTH_CACHE_HEADER_NAMES: readonly string[] = [
  "cache-control",
  "expires",
  "pragma",
];

export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
};
