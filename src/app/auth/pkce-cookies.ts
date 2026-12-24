import type { NextResponse } from "next/server";
import { authCookieOptions } from "@/lib/supabase/cookie-options";

/*
 * PKCE verifier cookie helpers shared by /auth/google and /auth/callback
 * (specs/google-signin-cookie-cleanup.md V), and the session cookie expiry
 * /auth/callback applies to a refused sign-in (specs/signin-wording-cleanup.md
 * B). Not a route: Next route files may not export helpers.
 *
 * @supabase/ssr writes the verifier cookies with its forced 400-day Max-Age.
 * They are single-use, so /auth/google shortens them and /auth/callback
 * expires them. Everything here works on cookie NAMES only: no helper reads,
 * logs or echoes a cookie value, and none calls signOut or contacts Supabase.
 */

/** Lifetime of a verifier cookie written by /auth/google (10 minutes). */
export const PKCE_VERIFIER_MAX_AGE_SECONDS = 600;

// <key>-code-verifier, <key>-flow-<flowId>-code-verifier and
// <key>-flows-code-verifier, where <key> is sb-<projectRef>-auth-token, plus
// the optional .N chunk suffix @supabase/ssr adds to large values.
const PKCE_VERIFIER_NAME =
  /^sb-[a-z0-9]{1,64}-auth-token(?:-flow-[A-Za-z0-9_-]{8,64}|-flows)?-code-verifier(?:\.[0-9]{1,2})?$/;

/**
 * True only for a Supabase PKCE verifier cookie name. False for the session
 * cookie sb-<ref>-auth-token and its chunks, and for anything else.
 */
export function isPkceVerifierCookieName(name: string): boolean {
  return PKCE_VERIFIER_NAME.test(name);
}

// <key> itself or <key>.N, where <key> is sb-<projectRef>-auth-token and N is
// a chunk index in the form @supabase/ssr uses: 0, or any number with no
// leading zero.
const SESSION_NAME = /^(sb-[a-z0-9]{1,64}-auth-token)(?:\.(?:0|[1-9][0-9]*))?$/;

/** Attributes every verifier cookie this app writes carries. */
export function verifierCookieAttributes(maxAge: number) {
  const { path, httpOnly, sameSite, secure } = authCookieOptions();
  return { path, httpOnly, sameSite, secure, maxAge };
}

/**
 * Max-Age=0 and Expires at the epoch, for an empty value.
 *
 * The Expires is load-bearing: when a route handler has written through
 * cookies(), Next's finalizeResponse (appendMutableCookies) re-parses the
 * response's Set-Cookie headers and drops the falsy Max-Age=0, which would
 * leave an empty session cookie. A Date survives that re-parse.
 */
function expiredCookieAttributes() {
  return { ...verifierCookieAttributes(0), expires: new Date(0) };
}

/**
 * Expires every name in `names` that is a PKCE verifier cookie; other names
 * are ignored. Direct deletion on the response, which takes precedence over
 * anything written through the cookie store.
 */
export function expireVerifierCookies(
  res: NextResponse,
  names: Iterable<string>,
): void {
  const attributes = expiredCookieAttributes();
  for (const name of new Set(names)) {
    if (isPkceVerifierCookieName(name)) res.cookies.set(name, "", attributes);
  }
}

/**
 * Expires the Supabase session cookie sb-<ref>-auth-token and every .N chunk
 * of it named in `names`, plus the unchunked name of each, so a session
 * stored whole or in chunks is removed either way. Other names, verifier
 * cookies included, are ignored. Like expireVerifierCookies, this is direct
 * deletion on the response and beats anything written through the cookie
 * store, signOut's writes included.
 */
export function expireSessionCookies(
  res: NextResponse,
  names: Iterable<string>,
): void {
  const attributes = expiredCookieAttributes();
  const expired = new Set<string>();
  for (const name of names) {
    const match = SESSION_NAME.exec(name);
    if (match) expired.add(match[1]!).add(name);
  }
  for (const name of expired) res.cookies.set(name, "", attributes);
}

/** Names of the PKCE verifier cookies in a list of cookies (values unused). */
export function verifierCookieNames(
  cookies: Iterable<{ name: string }>,
): string[] {
  const names: string[] = [];
  for (const { name } of cookies) {
    if (isPkceVerifierCookieName(name)) names.push(name);
  }
  return names;
}
