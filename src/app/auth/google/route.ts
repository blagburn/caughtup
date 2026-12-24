import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import {
  expireVerifierCookies,
  isPkceVerifierCookieName,
  PKCE_VERIFIER_MAX_AGE_SECONDS,
  verifierCookieAttributes,
  verifierCookieNames,
} from "@/app/auth/pkce-cookies";
import {
  allowGoogleSignInEnabled,
  readerAuthConfigured,
} from "@/lib/allowlist-user";
import {
  buildGoogleOAuthParams,
  isSupabaseAuthorizeUrl,
} from "@/lib/google-signin";
import {
  appUrl,
  parseAppOrigin,
  redirectTo,
  withSecurityHeaders,
} from "@/lib/http";
import { NO_STORE_HEADERS } from "@/lib/supabase/cookie-options";
import { createClient } from "@/lib/supabase/server";

/*
 * Start of "Sign in with Google" (specs/google-sign-in.md A).
 *
 * A plain GET link (not a form POST, which the page's `form-action 'self'`
 * would block on the redirect to supabase.co). Creates the PKCE verifier
 * cookie through the shared server client, then 307s to the Supabase
 * authorize URL once it has been checked against NEXT_PUBLIC_SUPABASE_URL and
 * APP_ORIGIN. Every failure fails closed to /signin?error=unavailable.
 *
 * Next answers HEAD by running GET, which would set a stray verifier cookie,
 * so any method other than GET gets 405 before a client is created (HEAD
 * itself stays un-exported). A cross-site start (`Sec-Fetch-Site` present and
 * not `same-origin` or `none`) gets /signin?error=unavailable with no Supabase
 * call and no cookie written or expired, so another site cannot replace a
 * pending sign-in (specs/signin-wording-cleanup.md C.5). Only the request
 * method, `Sec-Fetch-Site` and the cookies are read from the request: no other
 * header (Host, X-Forwarded-Host, Origin, Referer) and no query param, so the
 * only inputs to any URL are env values. Every response is no-store, since it
 * may set the verifier cookie.
 *
 * Verifier cookies (specs/google-signin-cookie-cleanup.md G and
 * specs/signin-wording-cleanup.md C.4): on success only the verifiers this
 * response writes (the new flow slot, the flow index and the fixed key) are
 * re-set on the response with Max-Age=600 instead of @supabase/ssr's 400 days
 * (response cookies take precedence over cookie-store writes). A verifier
 * whose store value still equals the request value was not written here, so a
 * pending magic-link slot keeps its own expiry. Every unavailable exit after
 * the Sec-Fetch-Site check expires the verifiers on the request and any
 * written in this response. Values are compared and passed through on
 * success, never logged. The 405 writes no cookie.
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

// No header and no query value may influence any URL built here.
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (request.method !== "GET") return methodNotAllowed();

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && !ALLOWED_FETCH_SITES.has(fetchSite)) {
    return noStore(redirectTo(appUrl("/signin?error=unavailable")));
  }

  // Names only: any stale verifier on the request is expired on failure.
  const requestVerifiers = verifierCookieNames(request.cookies.getAll());

  const origin = parseAppOrigin(process.env.APP_ORIGIN);
  if (
    !allowGoogleSignInEnabled() ||
    !readerAuthConfigured() ||
    origin === null
  ) {
    return unavailable(requestVerifiers);
  }
  if (parseAppOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL) === null) {
    return unavailable(requestVerifiers);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth(
      buildGoogleOAuthParams(origin),
    );
    const url = data?.url;
    if (
      error ||
      typeof url !== "string" ||
      !isSupabaseAuthorizeUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL, origin)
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
      // An empty value is a verifier the client removed: keep it removed.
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
