import { NextResponse, type NextRequest } from "next/server";
import {
  isAllowedReader,
  readerAuthConfigured,
} from "@/lib/allowlist-user";
import { API_CSP, buildPageCsp, generateNonce } from "@/lib/csp";
import {
  appUrl,
  redirectTo,
  unauthorizedJson,
  withSecurityHeaders,
} from "@/lib/http";
import { classifyPath, type RouteClass } from "@/lib/route-policy";
import { AUTH_CACHE_HEADER_NAMES } from "@/lib/supabase/cookie-options";
import { supabasePublicConfigured } from "@/lib/supabase/env";
import { createMiddlewareClient } from "@/lib/supabase/middleware-client";

/*
 * Auth gate for every request (spec "Auth rules" 5 and "Headers / noindex").
 *
 * - Public (exact paths only): /signin, /demo, /auth/callback, /api/editions.
 * - Everything else needs a server-validated user (`getUser()`, never
 *   `getSession()`) who passes the reader allowlist (X user id and/or email).
 * - Failure: pages -> 307 /signin, /api/* -> 401 {"error":"unauthorized"}.
 * - Missing/invalid reader auth config (APP_ORIGIN plus ALLOWED_X_USER_ID or
 *   ALLOWED_EMAIL) or missing Supabase public env fails closed (no Edge throw).
 * - Every response carries X-Robots-Tag (plus the other security headers).
 * - CSP (slice 2 spec E): pages get a fresh nonce per request, set on the
 *   response and forwarded on the request (`x-nonce` and
 *   `content-security-policy`) so Next stamps its own scripts with it;
 *   /api/* gets API_CSP. Exactly one CSP header either way.
 */

interface CspPlan {
  policy: string;
  /** Null for /api/*: nothing there renders scripts. */
  nonce: string | null;
}

function cspPlan(request: NextRequest, routeClass: RouteClass): CspPlan {
  const pathname = request.nextUrl.pathname;
  const isApi = routeClass === "api" || pathname === "/api" || pathname.startsWith("/api/");
  if (isApi) return { policy: API_CSP, nonce: null };
  const nonce = generateNonce();
  return { policy: buildPageCsp(nonce), nonce };
}

/**
 * Moves auth state written to the cookie carrier onto the response we return:
 * the cookies themselves plus the no-cache headers @supabase/ssr sends with
 * them, so a CDN never caches a response that carries a session.
 */
function copyCookies(from: NextResponse, to: NextResponse): NextResponse {
  try {
    for (const cookie of from.cookies.getAll()) {
      to.cookies.set(cookie);
    }
    for (const name of AUTH_CACHE_HEADER_NAMES) {
      const value = from.headers.get(name);
      if (value !== null) to.headers.set(name, value);
    }
  } catch {
    // Never fail the response because cookie plumbing threw on Edge.
  }
  return to;
}

/** Reader gate plus Supabase public env (preview often has only one side set). */
function middlewareAuthReady(): boolean {
  return readerAuthConfigured() && supabasePublicConfigured();
}

/** Absolute redirect Location; relative appUrl() breaks Next 16 when APP_ORIGIN is unset. */
function absoluteRedirectLocation(request: NextRequest, path: string): string {
  return new URL(appUrl(path), request.nextUrl).toString();
}

function failClosed(request: NextRequest): NextResponse {
  const routeClass = classifyPath(request.nextUrl.pathname);
  if (routeClass === "public") {
    try {
      return pass(request, cspPlan(request, routeClass));
    } catch {
      return withSecurityHeaders(NextResponse.next(), API_CSP);
    }
  }
  try {
    return deny(request, routeClass, cspPlan(request, routeClass));
  } catch {
    const res =
      routeClass === "api"
        ? unauthorizedJson()
        : redirectTo(absoluteRedirectLocation(request, "/signin"));
    return withSecurityHeaders(res, API_CSP);
  }
}

function deny(
  request: NextRequest,
  routeClass: RouteClass,
  csp: CspPlan,
  cookieCarrier?: NextResponse,
): NextResponse {
  const res =
    routeClass === "api"
      ? unauthorizedJson()
      : redirectTo(absoluteRedirectLocation(request, "/signin"));
  withSecurityHeaders(res, csp.policy);
  return cookieCarrier ? copyCookies(cookieCarrier, res) : res;
}

/** Pass-through; pages get the nonce and CSP on the request for Next to use. */
function pass(
  request: NextRequest,
  csp: CspPlan,
  cookieCarrier?: NextResponse,
): NextResponse {
  let res: NextResponse;
  if (csp.nonce === null && !cookieCarrier) {
    // Public /api/editions: nothing to forward, so the request headers
    // (including its bearer token) are not copied into override headers.
    res = NextResponse.next();
  } else {
    // Cloned after any cookie refresh, so server components see the new cookies.
    const headers = new Headers(request.headers);
    if (csp.nonce !== null) {
      headers.set("x-nonce", csp.nonce);
      headers.set("content-security-policy", csp.policy);
    }
    res = NextResponse.next({ request: { headers } });
  }
  withSecurityHeaders(res, csp.policy);
  return cookieCarrier ? copyCookies(cookieCarrier, res) : res;
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  try {
    const routeClass = classifyPath(request.nextUrl.pathname);
    const csp = cspPlan(request, routeClass);

    if (routeClass === "public") {
      return pass(request, csp);
    }

    if (!middlewareAuthReady()) {
      return deny(request, routeClass, csp);
    }

    // Collects any cookie writes (token refresh, sign-out) so they reach the browser
    // on whichever response we return.
    const cookieCarrier = NextResponse.next();

    try {
      const supabase = createMiddlewareClient(request, cookieCarrier);
      const { data, error } = await supabase.auth.getUser();
      const user = error ? null : data.user;

      if (!user) {
        return deny(request, routeClass, csp, cookieCarrier);
      }

      if (!isAllowedReader(user)) {
        // A real session for someone who is not the allowlisted reader is signed out.
        await supabase.auth.signOut();
        return deny(request, routeClass, csp, cookieCarrier);
      }
    } catch {
      return deny(request, routeClass, csp, cookieCarrier);
    }

    return pass(request, csp, cookieCarrier);
  } catch {
    return failClosed(request);
  }
}

export default middleware;

/*
 * Anchored exclusions (slice 2 spec F): only /_next/static/..., the exact
 * /_next/image path (query allowed), /favicon.ico and /robots.txt skip
 * middleware. Look-alikes such as /robots.txt.evil or /_next/imagex run it
 * and are auth-gated. The `$` anchors sit inside the lookahead, so they test
 * the end of the whole pathname.
 */
export const config = {
  matcher: ["/((?!_next/static/|_next/image$|favicon\\.ico$|robots\\.txt$).*)"],
};
