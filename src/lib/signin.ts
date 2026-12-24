import { isAllowedEmail, normalizeEmail } from "@/lib/allowlist";
import { parseAppOrigin } from "@/lib/http";

/**
 * Magic-link request (spec "Auth rules" 2 and 3).
 *
 * The allowlist is checked BEFORE any Supabase call. Every path - allowed,
 * refused, misconfigured, Supabase error, thrown exception - resolves to the
 * same neutral message, so the response never reveals whether an address is
 * on the list.
 */

export const NEUTRAL_MESSAGE =
  "If that address is on the list, a sign-in link is on its way.";

/**
 * Minimum time the /signin server action takes to respond, on every path.
 * Applied in the action wrapper (src/app/signin/actions.ts), not here, so
 * requestMagicLink stays fast to unit-test.
 */
export const SIGN_IN_MIN_RESPONSE_MS = 450;

export interface SignInWithOtpParams {
  email: string;
  options: {
    shouldCreateUser: boolean;
    emailRedirectTo: string;
  };
}

export interface RequestMagicLinkDeps {
  allowedEmail?: string;
  appOrigin?: string;
  /** Accepted for call-site convenience and deliberately ignored: redirects come only from appOrigin. */
  headers?: Headers | Record<string, string | undefined>;
  signInWithOtp: (
    params: SignInWithOtpParams,
  ) => Promise<{ data?: unknown; error?: unknown }>;
}

export async function requestMagicLink(
  rawEmail: string | null | undefined,
  deps: RequestMagicLinkDeps,
): Promise<{ message: string }> {
  const neutral = { message: NEUTRAL_MESSAGE };

  const origin = parseAppOrigin(deps.appOrigin);
  if (origin === null) return neutral;

  if (!isAllowedEmail(rawEmail, deps.allowedEmail)) return neutral;
  // isAllowedEmail only returns true for a string input.
  const email = normalizeEmail(rawEmail as string);

  try {
    // Any returned { error } is intentionally ignored (no enumeration, no detail).
    await deps.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${origin}/auth/callback`,
      },
    });
  } catch {
    // Swallowed into the same neutral message.
  }

  return neutral;
}

/**
 * Fixed sentences for `/signin?error=<code>` (specs/google-sign-in.md C.1).
 * A Map, so prototype keys such as "__proto__" or "toString" never match.
 */
const SIGNIN_ERROR_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["not_allowed", "That account can't sign in to caughtUp."],
  ["failed", "Sign-in didn't finish. Try again."],
  [
    "unavailable",
    "X sign-in isn't available right now. Use the email link below.",
  ],
]);

/**
 * The sentence for a known error code, else null. Only a single string value
 * can match; arrays (repeated params), unknown, and oversized values return
 * null. The raw value itself is never returned or rendered.
 */
export function signinErrorMessage(
  code: string | string[] | null | undefined,
): string | null {
  if (typeof code !== "string") return null;
  return SIGNIN_ERROR_MESSAGES.get(code) ?? null;
}
