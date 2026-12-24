import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import {
  expireSessionCookies,
  expireVerifierCookies,
  verifierCookieNames,
} from "@/app/auth/pkce-cookies";
import {
  isAllowedReader,
  readerAuthConfigured,
  readerIdentitiesAccepted,
} from "@/lib/allowlist-user";
import { PKCE_FLOW_ID_PATTERN } from "@/lib/x-signin";
import { appUrl, parseAppOrigin, redirectTo } from "@/lib/http";
import { safeNextPath } from "@/lib/safe-next";
import { NO_STORE_HEADERS } from "@/lib/supabase/cookie-options";
import { createClient } from "@/lib/supabase/server";

/*
 * Magic-link landing (spec "Auth rules" 3 and 4).
 *
 * Exchanges the PKCE code, then re-validates the user with getUser() and
 * re-checks the allowlist. A non-allowlisted session is signed out. Every
 * redirect is built from APP_ORIGIN, never from request host headers.
 *
 * Also the landing for "Sign in with X" and optional Google (specs/x-sign-in.md
 * B; specs/google-sign-in.md B). An
 * OAuth error (`error` / `error_code` in the query) short-circuits before any
 * code exchange and maps to a fixed /signin?error=<code>; the raw values are
 * never echoed.
 *
 * Per-flow verifiers (specs/signin-wording-cleanup.md C): a single, valid
 * `sb_flow_id` makes the exchange read only that flow's verifier slot. A
 * repeated or malformed one fails before any exchange. With none, the exchange
 * reads the fixed verifier key, so links sent before flow ids still work.
 *
 * Provider identity checks (specs/x-sign-in.md B): `identities` on the getUser()
 * result must be an array of objects that each name a non-empty string
 * `provider`; every Google identity must carry `email_verified === true` and an
 * allowlisted `identity_data.email`; every x/twitter identity must carry an
 * allowlisted `identity_data.sub`. A refusal clears the session and answers
 * /signin?error=failed.
 *
 * This route writes (or clears) the session cookies, so every response is
 * marked no-store: a CDN must never cache one and replay it to someone else.
 * Once the exchange has succeeded, every failure path clears the session
 * (clearSession) and then expires the session cookie and its chunks directly
 * on the response, by name, so no session cookie survives a refused sign-in
 * whatever signOut did. The success path never touches the session cookies.
 *
 * The PKCE verifier cookies are single-use, so every exit, success included,
 * expires the ones on the request (specs/google-signin-cookie-cleanup.md C).
 * Only cookie names are read here, never values.
 */

export const dynamic = "force-dynamic";

function noStore(res: NextResponse): NextResponse {
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    res.headers.set(key, value);
  }
  return res;
}

/**
 * Clears the session the exchange just created. The default (global) signOut
 * returns an error WITHOUT clearing the local cookies when the revoke call
 * fails (5xx, 429, network), so on an error or a throw fall back to a
 * local-only signOut, which clears the cookies before any network call.
 * Best effort: never throws.
 */
async function clearSession(supabase: SupabaseClient): Promise<void> {
  try {
    const { error } = await supabase.auth.signOut();
    if (!error) return;
  } catch {
    // Fall through to the local signOut.
  }
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Nothing more to try; the caller still redirects to /signin.
  }
}

/**
 * Redirect for a signed-in, allowlisted user. Building the Location header
 * can throw (e.g. a value that is not a valid header ByteString), so any
 * failure falls back to the default landing page instead of a 500.
 */
function redirectSignedIn(origin: string, request: NextRequest): NextResponse {
  try {
    const next = safeNextPath(request.nextUrl.searchParams.get("next"));
    return redirectTo(`${origin}${next}`);
  } catch {
    return redirectTo(`${origin}/archive`);
  }
}

/**
 * Names in the request's cookie store, which holds what the exchange and
 * signOut wrote. Values are never read.
 */
async function storeCookieNames(): Promise<string[]> {
  try {
    return (await cookies()).getAll().map(({ name }) => name);
  } catch {
    return [];
  }
}

/**
 * Refuses a sign-in after a successful exchange: clears the session, then
 * expires on `res` the session cookie and its chunks found on the request or
 * in the cookie store. Never throws.
 */
async function refuse(
  supabase: SupabaseClient,
  request: NextRequest,
  res: NextResponse,
): Promise<NextResponse> {
  await clearSession(supabase);
  const names = request.cookies.getAll().map(({ name }) => name);
  expireSessionCookies(res, [...names, ...(await storeCookieNames())]);
  return res;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const res = await handleCallback(request);
  expireVerifierCookies(res, verifierCookieNames(request.cookies.getAll()));
  return res;
}

async function handleCallback(request: NextRequest): Promise<NextResponse> {
  const signin = noStore(redirectTo(appUrl("/signin")));

  const origin = parseAppOrigin(process.env.APP_ORIGIN);
  if (!readerAuthConfigured() || origin === null) return signin;

  const failed = () => noStore(redirectTo(`${origin}/signin?error=failed`));
  const notAllowed = () =>
    noStore(redirectTo(`${origin}/signin?error=not_allowed`));

  // Supabase reports an OAuth failure in the query, e.g.
  // error=access_denied&error_code=signup_disabled for an unknown Google
  // account. Never exchange a code that arrives alongside an error.
  const params = request.nextUrl.searchParams;
  if (params.has("error") || params.has("error_code")) {
    return params.get("error_code") === "signup_disabled"
      ? notAllowed()
      : failed();
  }

  const code = params.get("code");
  if (!code) return signin;

  const flowIds = params.getAll("sb_flow_id");
  if (flowIds.length > 1) return failed();
  const flowId = flowIds[0] ?? null;
  if (flowId !== null && !PKCE_FLOW_ID_PATTERN.test(flowId)) return failed();

  // Outside the try so the catch knows whether a session may already exist.
  let supabase: SupabaseClient | null = null;
  let exchanged = false;

  try {
    supabase = await createClient();

    const { error: exchangeError } =
      flowId === null
        ? await supabase.auth.exchangeCodeForSession(code)
        : await supabase.auth.exchangeCodeForSession(code, { flowId });
    if (exchangeError) return failed();
    exchanged = true;

    const { data, error } = await supabase.auth.getUser();
    const user = error ? null : data.user;
    if (!user) return await refuse(supabase, request, failed());
    if (!isAllowedReader(user)) {
      return await refuse(supabase, request, notAllowed());
    }
    if (!readerIdentitiesAccepted(user.identities)) {
      return await refuse(supabase, request, failed());
    }
  } catch {
    if (exchanged && supabase !== null) {
      return await refuse(supabase, request, failed());
    }
    return failed();
  }

  return noStore(redirectSignedIn(origin, request));
}
