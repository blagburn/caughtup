import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { appUrl, parseAppOrigin, withSecurityHeaders } from "@/lib/http";
import { authCookieOptions } from "@/lib/supabase/cookie-options";
import { createClient } from "@/lib/supabase/server";

/*
 * POST /auth/signout (specs/hub-settings.md "POST /auth/signout").
 *
 * In order: config present (fail closed) -> Origin equals APP_ORIGIN exactly,
 * or is `null` on a same-origin navigation (no Supabase call before this) ->
 * getUser() -> local sign-out when there is
 * a user -> 303 to exactly appUrl("/signin"). The 303 always expires every
 * `sb-*` cookie. No query, form field or request header picks the
 * destination. Every other method is 405 and never calls Supabase, so a
 * prefetch or link can never sign the reader out.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";

function forbidden(): Response {
  const res = NextResponse.json({ error: "forbidden" }, { status: 403 });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

/*
 * Under `Referrer-Policy: no-referrer` a same-origin form POST carries
 * `Origin: null`; Fetch Metadata is browser-set and cannot be forged by a
 * cross-site page, so only that exact combination is accepted.
 */
function isSameOriginNavigation(headers: Headers, origin: string | null): boolean {
  return (
    origin === "null" &&
    headers.get("sec-fetch-site") === "same-origin" &&
    headers.get("sec-fetch-mode") === "navigate"
  );
}

const AUTH_COOKIE_NAME = /^sb-[A-Za-z0-9._-]+$/;

function authCookieNames(list: Iterable<{ name: string }>): string[] {
  const names = new Set<string>();
  for (const { name } of list) if (AUTH_COOKIE_NAME.test(name)) names.add(name);
  return [...names];
}

function requestCookieNames(cookieHeader: string | null): { name: string }[] {
  if (!cookieHeader) return [];
  return cookieHeader.split(";").map((part) => ({ name: part.split("=", 1)[0]!.trim() }));
}

function expiredCookieOptions() {
  const { httpOnly, sameSite, secure } = authCookieOptions();
  return { httpOnly, sameSite, secure, path: "/", maxAge: 0, expires: new Date(0) };
}

type CookieStore = Awaited<ReturnType<typeof cookies>>;

async function requestCookieStore(): Promise<CookieStore | null> {
  try {
    return await cookies();
  } catch {
    return null;
  }
}

function expireThroughStore(store: CookieStore | null, options: ReturnType<typeof expiredCookieOptions>): boolean {
  if (!store) return false;
  try {
    for (const name of authCookieNames(store.getAll())) store.set(name, "", options);
    return true;
  } catch {
    return false;
  }
}

function storeCookieNames(store: CookieStore | null): string[] {
  if (!store) return [];
  try {
    return authCookieNames(store.getAll());
  } catch {
    return [];
  }
}

function expireAuthCookies(request: Request, store: CookieStore | null, res: NextResponse): void {
  const options = expiredCookieOptions();
  if (expireThroughStore(store, options)) return;
  console.error("auth_signout_cookie_store_error");
  const names = new Set(authCookieNames(requestCookieNames(request.headers.get("cookie"))));
  for (const name of storeCookieNames(store)) names.add(name);
  for (const name of names) res.cookies.set(name, "", options);
}

function toSignin(): NextResponse {
  const res = new NextResponse(null, { status: 303, headers: { Location: appUrl("/signin") } });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

export async function POST(request: Request): Promise<Response> {
  const allowedEmail = process.env.ALLOWED_EMAIL;
  const appOrigin = parseAppOrigin(process.env.APP_ORIGIN);
  if (!allowedEmail?.trim() || appOrigin === null) return forbidden();

  const origin = request.headers.get("origin");
  if (origin !== appOrigin && !isSameOriginNavigation(request.headers, origin)) return forbidden();

  const store = await requestCookieStore();
  try {
    const supabase: SupabaseClient = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Fixed code only: the error may carry identity or session details.
    console.error("auth_signout_error");
  }

  const res = toSignin();
  expireAuthCookies(request, store, res);
  return res;
}

/** Every other method: 405, Supabase is never called. */
type Handler = (request?: Request) => Promise<Response>;

const methodNotAllowed: Handler = async () => {
  const res = NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
  res.headers.set("Allow", "POST");
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
};

export const GET: Handler = methodNotAllowed;
export const HEAD: Handler = methodNotAllowed;
export const PUT: Handler = methodNotAllowed;
export const PATCH: Handler = methodNotAllowed;
export const DELETE: Handler = methodNotAllowed;
export const OPTIONS: Handler = methodNotAllowed;
