import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import {
  expireVerifierCookies,
  isPkceVerifierCookieName,
  PKCE_VERIFIER_MAX_AGE_SECONDS,
  verifierCookieAttributes,
  verifierCookieNames,
} from "@/app/auth/pkce-cookies";
import { readerAuthConfigured } from "@/lib/allowlist-user";
import {
  appUrl,
  parseAppOrigin,
  redirectTo,
  withSecurityHeaders,
} from "@/lib/http";
import { NO_STORE_HEADERS } from "@/lib/supabase/cookie-options";
import { createClient } from "@/lib/supabase/server";
import { buildXOAuthParams, isSupabaseXAuthorizeUrl } from "@/lib/x-signin";

/*
 * Start of "Sign in with X" (specs/x-sign-in.md A). Mirrors /auth/google with
 * provider `x` and read-only OAuth 2.0 scopes configured in Supabase only.
 */

export const dynamic = "force-dynamic";

function noStore(res: NextResponse): NextResponse {
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    res.headers.set(key, value);
  }
  return res;
}

function unavailable(verifierNames: Iterable<string>): NextResponse {
  const res = noStore(redirectTo(appUrl("/signin?error=unavailable")));
  expireVerifierCookies(res, verifierNames);
  return res;
}

/** Verifier cookie names in the cookie store; [] if it cannot be read. */
async function storeVerifierNames(): Promise<string[]> {
  try {
    return verifierCookieNames((await cookies()).getAll());
  } catch {
    return [];
  }
}

function methodNotAllowed(): NextResponse {
  return noStore(
    withSecurityHeaders(
      new NextResponse(null, { status: 405, headers: { Allow: "GET" } }),
    ),
  );
}

/** Sec-Fetch-Site values that may start a sign-in; a missing header is allowed too. */
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (request.method !== "GET") return methodNotAllowed();

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && !ALLOWED_FETCH_SITES.has(fetchSite)) {
    return noStore(redirectTo(appUrl("/signin?error=unavailable")));
  }

  const requestVerifiers = verifierCookieNames(request.cookies.getAll());

  const origin = parseAppOrigin(process.env.APP_ORIGIN);
  if (!readerAuthConfigured() || origin === null) {
    return unavailable(requestVerifiers);
  }
  if (parseAppOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL) === null) {
    return unavailable(requestVerifiers);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth(
      buildXOAuthParams(origin),
    );
    const url = data?.url;
    if (
      error ||
      typeof url !== "string" ||
      !isSupabaseXAuthorizeUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL, origin)
    ) {
      return unavailable([
        ...requestVerifiers,
        ...(await storeVerifierNames()),
      ]);
    }

    const res = noStore(redirectTo(url));
    const shortLived = verifierCookieAttributes(PKCE_VERIFIER_MAX_AGE_SECONDS);
    const requestValues = new Map(
      request.cookies
        .getAll()
        .filter(({ name }) => isPkceVerifierCookieName(name))
        .map(({ name, value }) => [name, value]),
    );
    const removed: string[] = [];
    for (const { name, value } of (await cookies()).getAll()) {
      if (!isPkceVerifierCookieName(name)) continue;
      if (value === "") removed.push(name);
      else if (requestValues.get(name) !== value) {
        res.cookies.set(name, value, shortLived);
      }
    }
    expireVerifierCookies(res, removed);
    return res;
  } catch {
    return unavailable([...requestVerifiers, ...(await storeVerifierNames())]);
  }
}