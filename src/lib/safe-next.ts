/**
 * Open-redirect guard for the auth callback `next` param (spec "Auth rules" 4).
 * Only a same-origin relative path is honored; everything else -> /archive.
 */

const DEFAULT_NEXT = "/archive";
const PROBE_ORIGIN = "https://caughtup.invalid";
// The raw param must be plain printable ASCII: no spaces, controls, or
// non-ASCII (which could not be sent in a Location header unencoded anyway).
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
// After percent-decoding: anything outside printable ASCII + space, i.e. C0
// controls, DEL, C1 controls (U+0080-U+009F), and every other non-ASCII char.
const NON_PRINTABLE_ASCII = /[^\x20-\x7e]/;
const HAS_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function isSafeRelativePath(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !value.includes("\\") &&
    !CONTROL_CHARS.test(value) &&
    !HAS_SCHEME.test(value)
  );
}

/**
 * Resolves `value` the way a browser would against a probe origin: it must
 * stay on that origin, and the resolved path must itself still be a safe
 * relative path. The second check catches dot segments that collapse into a
 * protocol-relative path, e.g. `/.//evil.com` and `/..//evil.com` -> `//evil.com`.
 */
function resolvesToSafePath(value: string): boolean {
  try {
    const url = new URL(value, PROBE_ORIGIN);
    return url.origin === PROBE_ORIGIN && isSafeRelativePath(url.pathname);
  } catch {
    return false;
  }
}

export function safeNextPath(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0) return DEFAULT_NEXT;
  if (!PRINTABLE_ASCII.test(raw)) return DEFAULT_NEXT;
  if (!isSafeRelativePath(raw)) return DEFAULT_NEXT;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return DEFAULT_NEXT;
  }
  if (NON_PRINTABLE_ASCII.test(decoded)) return DEFAULT_NEXT;
  if (!isSafeRelativePath(decoded)) return DEFAULT_NEXT;

  if (!resolvesToSafePath(raw) || !resolvesToSafePath(decoded)) {
    return DEFAULT_NEXT;
  }

  return raw;
}
