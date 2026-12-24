import { parseAppOrigin } from "@/lib/http";

/**
 * X (Twitter) sign-in helpers (specs/x-sign-in.md A.3, A.4, A.6). Pure, so they
 * unit-test without Next. Supabase "X / Twitter (OAuth 2.0)" provider key is
 * `x`. Legacy responses may still say `twitter` in authorize URLs or identities.
 * No extra scopes are requested here; configure minimal read-only scopes in the
 * Supabase dashboard only.
 */

/** Provider string passed to `signInWithOAuth` for Supabase OAuth 2.0 X sign-in. */
export const SUPABASE_X_OAUTH_PROVIDER = "x" as const;

/** Provider values Supabase may use for X on authorize URLs and user identities. */
export const SUPABASE_X_PROVIDER_ALIASES = new Set<string>([
  SUPABASE_X_OAUTH_PROVIDER,
  "twitter",
]);

const AUTHORIZE_PATH = "/auth/v1/authorize";

/** Printable ASCII only (0x21-0x7e): no space, control, DEL or non-ASCII. */
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;

/** Shape of the SDK's PKCE flow id (`sb_flow_id`), the same rule auth-js uses. */
export const PKCE_FLOW_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export interface XOAuthParams {
  provider: typeof SUPABASE_X_OAUTH_PROVIDER;
  options: {
    redirectTo: string;
    skipBrowserRedirect: true;
  };
}

/**
 * Arguments for `supabase.auth.signInWithOAuth`. `redirectTo` is exactly
 * `origin + "/auth/callback"`; the SDK appends `?sb_flow_id=<flowId>` to it.
 * Deliberately no `queryParams` and no `scopes` (read-only defaults in Supabase).
 */
export function buildXOAuthParams(origin: string): XOAuthParams {
  return {
    provider: SUPABASE_X_OAUTH_PROVIDER,
    options: {
      redirectTo: `${origin}/auth/callback`,
      skipBrowserRedirect: true,
    },
  };
}

/** The single value of `name`, or null when it is missing or repeated. */
function singleParam(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

/**
 * The raw authority and path of `url` as written, before any WHATWG
 * normalization (dot segments, %2e, backslashes, stripped tabs). `url` must
 * start with exactly `protocol + "//"`; otherwise null.
 */
function rawAuthorityAndPath(
  url: string,
  protocol: string,
): { authority: string; path: string } | null {
  const prefix = `${protocol}//`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);

  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const afterAuthority = authorityEnd === -1 ? "" : rest.slice(authorityEnd);

  const pathEnd = afterAuthority.search(/[?#]/);
  const path = pathEnd === -1 ? afterAuthority : afterAuthority.slice(0, pathEnd);
  return { authority, path };
}

/**
 * True when `redirectTo` is exactly `origin + "/auth/callback?sb_flow_id=" +
 * <flow id>`, with nothing else in it: no other parameter, no second
 * `sb_flow_id`, no fragment.
 */
function isFlowCallbackUrl(redirectTo: string | null, origin: string): boolean {
  if (redirectTo === null) return false;
  const prefix = `${origin}/auth/callback?sb_flow_id=`;
  if (!redirectTo.startsWith(prefix)) return false;
  return PKCE_FLOW_ID_PATTERN.test(redirectTo.slice(prefix.length));
}

/**
 * True only for the Supabase X/Twitter authorize URL this app expects to send
 * the browser to: an absolute URL with no userinfo, on exactly the Supabase
 * origin (https, or http only when the Supabase URL itself is http, for local
 * development), path exactly `/auth/v1/authorize`, `provider=x` (or legacy
 * `twitter`), and
 * `redirect_to` exactly `appOrigin + "/auth/callback?sb_flow_id=" + <flow id>`
 * (flow id matching PKCE_FLOW_ID_PATTERN, no other parameter). The bare
 * callback is refused. Anything else, including a missing or invalid
 * `supabaseUrl` / `appOrigin`, is refused.
 */
export function isSupabaseXAuthorizeUrl(
  url: string | null | undefined,
  supabaseUrl: string | null | undefined,
  appOrigin: string | null | undefined,
): boolean {
  if (typeof url !== "string" || url.length === 0) return false;
  if (!PRINTABLE_ASCII.test(url)) return false;
  if (url.includes("\\") || url.includes("#")) return false;

  const supabaseOrigin = parseAppOrigin(supabaseUrl ?? undefined);
  const origin = parseAppOrigin(appOrigin ?? undefined);
  if (supabaseOrigin === null || origin === null) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const supabaseProtocol = new URL(supabaseOrigin).protocol;
  const protocolOk =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && supabaseProtocol === "http:");
  if (!protocolOk) return false;

  const raw = rawAuthorityAndPath(url, parsed.protocol);
  if (raw === null) return false;
  if (raw.authority.includes("@")) return false;
  if (raw.path !== AUTHORIZE_PATH) return false;

  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.origin !== supabaseOrigin) return false;
  if (parsed.pathname !== AUTHORIZE_PATH) return false;

  const provider = singleParam(parsed.searchParams, "provider");
  if (provider === null || !SUPABASE_X_PROVIDER_ALIASES.has(provider)) {
    return false;
  }
  if (!isFlowCallbackUrl(singleParam(parsed.searchParams, "redirect_to"), origin)) {
    return false;
  }

  return true;
}