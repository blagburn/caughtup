/** Shared zero-PII guards for repo hygiene and demo fixture tests. */

const SAFE_EMAIL_DOMAINS = new Set([
  "example.com",
  "example.org",
  "users.noreply.github.com",
  "localhost",
]);

const SAFE_SUPABASE_HOSTS = new Set([
  "example.supabase.co",
  "your-project.supabase.co",
  /** Vitest fixture ref (20 chars), not a real project. */
  "abcdefghijklmnopqrst.supabase.co",
]);

const ALLOWED_X_USER_ID_LITERALS = new Set([
  "123456",
  "999999",
  /** CI / pgTAP allowlist fixture */
  "4242424242",
]);

const EMAIL_LOCAL_DOMAIN =
  /\b[A-Za-z0-9][A-Za-z0-9._%+-]*@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,})\b/g;

const SUPABASE_PROJECT_URL =
  /https:\/\/([a-z]{20})\.supabase\.co/gi;

const TRADEMARK_PATTERN = new RegExp(
  [["Ogil", "vy"].join(""), ["Mat", "her"].join("")].join("|"),
);

function isSafeEmailDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  if (SAFE_EMAIL_DOMAINS.has(d)) return true;
  if (d.endsWith(".example.com") || d.endsWith(".example.org")) return true;
  if (d.endsWith(".localhost")) return true;
  /** Single-label and typos used only in security / allowlist tests */
  if (
    d === "example.co" ||
    d === "example.comx" ||
    d === "example.test" ||
    d === "x.com" ||
    d === "evil.com" ||
    d === "y.z" ||
    d === "example.supabase.co" ||
    d === "pbs.twimg.com" ||
    d.endsWith(".evil.com")
  ) {
    return true;
  }
  return false;
}

/** Emails whose domain is not on the placeholder allowlist. */
export function disallowedEmailsIn(text: string): string[] {
  const hits: string[] = [];
  for (const match of text.matchAll(EMAIL_LOCAL_DOMAIN)) {
    const full = match[0];
    const domain = match[1];
    const index = match.index ?? 0;
    const before = index > 0 ? text[index - 1] : "";
    const prefix = text.slice(Math.max(0, index - 32), index);
    if (before === "." || before === "/") continue;
    if (before === ":" || /:\/\/[^/]*$/.test(prefix)) continue;
    if (isSafeEmailDomain(domain)) continue;
    hits.push(full);
  }
  return hits;
}

/** Real Supabase project hosts (20-char ref), excluding obvious placeholders. */
export function disallowedSupabaseUrlsIn(text: string): string[] {
  const hits: string[] = [];
  for (const match of text.matchAll(SUPABASE_PROJECT_URL)) {
    const host = `${match[1]!.toLowerCase()}.supabase.co`;
    if (SAFE_SUPABASE_HOSTS.has(host)) continue;
    hits.push(`https://${host}`);
  }
  return hits;
}

const X_USER_ID_CTX =
  /(?:ALLOWED_X_USER_ID|x_user_id|provider_id)\s*[:=,]\s*['"]?(\d{6,})/gi;

/** Hardcoded X user id literals outside obvious fixtures (src/supabase/runner/scripts only). */
export function disallowedXUserIdLiteralsIn(text: string): string[] {
  const hits: string[] = [];
  for (const match of text.matchAll(X_USER_ID_CTX)) {
    const digits = match[1]!;
    if (ALLOWED_X_USER_ID_LITERALS.has(digits)) continue;
    if (/^(\d)\1+$/.test(digits) && digits.length >= 6) continue;
    hits.push(digits);
  }
  return hits;
}

export function hasTrademark(text: string): boolean {
  return TRADEMARK_PATTERN.test(text);
}

export const privacyGuardLabels = {
  email: "non-placeholder email",
  supabase: "production Supabase URL",
  xUserId: "hardcoded X user id",
  trademark: "trademark",
} as const;