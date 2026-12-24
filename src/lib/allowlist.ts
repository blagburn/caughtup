/**
 * Matt-only allowlist (spec "Auth rules" 1).
 *
 * Exact match after trim + lowercase. No alias folding of any kind: Gmail
 * `+tags`, dots, and unicode look-alikes are all refused. Anything that is not
 * a single, plain, printable-ASCII address fails closed.
 */

const MAX_EMAIL_LENGTH = 254;

// ASCII control characters (incl. CR, LF, NUL, TAB, DEL) and commas, checked on
// the raw value BEFORE trimming so boundary CR/LF payloads are refused too.
const CONTROL_OR_COMMA = /[\x00-\x1f\x7f,]/;

// After trimming, only printable ASCII without spaces. Refusing non-ASCII
// outright also blocks case-mapping folds such as U+212A KELVIN SIGN -> "k".
const PRINTABLE_ASCII_NO_SPACE = /^[\x21-\x7e]+$/;

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

function canonicalOrNull(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_EMAIL_LENGTH) return null;
  if (CONTROL_OR_COMMA.test(raw)) return null;

  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!PRINTABLE_ASCII_NO_SPACE.test(trimmed)) return null;

  const at = trimmed.indexOf("@");
  if (at <= 0 || at !== trimmed.lastIndexOf("@") || at === trimmed.length - 1) {
    return null;
  }

  return normalizeEmail(trimmed);
}

export function isAllowedEmail(
  input: string | null | undefined,
  allowed?: string | undefined,
): boolean {
  const allowedCanonical = canonicalOrNull(allowed);
  if (allowedCanonical === null) return false;

  const inputCanonical = canonicalOrNull(input);
  if (inputCanonical === null) return false;

  return inputCanonical === allowedCanonical;
}
