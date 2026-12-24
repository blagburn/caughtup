import type { User } from "@supabase/supabase-js";
import { isAllowedEmail } from "@/lib/allowlist";
import { parseAppOrigin } from "@/lib/http";

/**
 * Reader gate: allowlisted X user id and/or magic-link email (specs/x-sign-in.md).
 *
 * Canonical X user id in JWT/identities: `identity_data.sub` on the `x` or
 * legacy `twitter` identity (numeric string). RLS `private.is_reader()` matches
 * the same value via
 * `auth.jwt() -> 'user_metadata' ->> 'provider_id'`.
 */

const X_USER_ID_PATTERN = /^\d{1,20}$/;

const X_PROVIDER_NAMES = new Set(["twitter", "x"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAllowedXUserId(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !X_USER_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function isAllowedXUserId(
  input: string | null | undefined,
  allowed?: string | undefined,
): boolean {
  const allowedCanonical = parseAllowedXUserId(allowed);
  if (allowedCanonical === null) return false;
  if (typeof input !== "string" || !X_USER_ID_PATTERN.test(input)) return false;
  return input === allowedCanonical;
}

/**
 * The X account id from `user.identities`, preferring `identity_data.sub` on a
 * twitter/x identity.
 */
export function canonicalXUserIdFromIdentities(
  identities: unknown,
): string | null {
  if (!Array.isArray(identities)) return null;
  for (const identity of identities) {
    if (!isRecord(identity)) continue;
    const provider = identity.provider;
    if (typeof provider !== "string" || !X_PROVIDER_NAMES.has(provider)) {
      continue;
    }
    const data = identity.identity_data;
    if (!isRecord(data)) continue;
    const sub = data.sub;
    if (typeof sub === "string" && X_USER_ID_PATTERN.test(sub)) return sub;
    const id = data.provider_id;
    if (typeof id === "string" && X_USER_ID_PATTERN.test(id)) return id;
  }
  return null;
}

export type ReaderUser = {
  email?: string | null;
  identities?: User["identities"];
  user_metadata?: User["user_metadata"];
};

function canonicalXUserIdFromUser(user: ReaderUser): string | null {
  const fromIdentities = canonicalXUserIdFromIdentities(user.identities);
  if (fromIdentities !== null) return fromIdentities;
  const meta = user.user_metadata;
  if (!isRecord(meta)) return null;
  const providerId = meta.provider_id;
  if (typeof providerId === "string" && X_USER_ID_PATTERN.test(providerId)) {
    return providerId;
  }
  return null;
}

export interface ReaderGateEnv {
  allowedEmail?: string;
  allowedXUserId?: string;
  appOrigin?: string;
}

/** True when APP_ORIGIN parses and at least one allowlist env is configured. */
export function readerAuthConfigured(env?: ReaderGateEnv): boolean {
  const origin = parseAppOrigin(env?.appOrigin ?? process.env.APP_ORIGIN);
  if (origin === null) return false;
  const hasEmail = Boolean((env?.allowedEmail ?? process.env.ALLOWED_EMAIL)?.trim());
  const hasX =
    parseAllowedXUserId(env?.allowedXUserId ?? process.env.ALLOWED_X_USER_ID) !==
    null;
  return hasEmail || hasX;
}

export function isAllowedReader(
  user: ReaderUser,
  env?: ReaderGateEnv,
): boolean {
  const allowedEmail = env?.allowedEmail ?? process.env.ALLOWED_EMAIL;
  const allowedX = env?.allowedXUserId ?? process.env.ALLOWED_X_USER_ID;
  if (isAllowedXUserId(canonicalXUserIdFromUser(user), allowedX)) return true;
  if (isAllowedEmail(user.email, allowedEmail)) return true;
  return false;
}

/**
 * Provider-specific identity checks after `getUser()` (specs/x-sign-in.md B).
 * Google identities still require verified allowlisted email when present;
 * twitter/x identities must carry an allowlisted `identity_data.sub`.
 */
export function readerIdentitiesAccepted(
  identities: unknown,
  env?: ReaderGateEnv,
): boolean {
  if (!Array.isArray(identities)) return false;
  const allowedEmail = env?.allowedEmail ?? process.env.ALLOWED_EMAIL;
  const allowedX = env?.allowedXUserId ?? process.env.ALLOWED_X_USER_ID;

  for (const identity of identities) {
    if (!isRecord(identity)) return false;
    const { provider } = identity;
    if (typeof provider !== "string" || provider === "") return false;

    if (provider === "google") {
      const data = identity.identity_data;
      if (!isRecord(data) || data.email_verified !== true) return false;
      const email = typeof data.email === "string" ? data.email : null;
      if (!isAllowedEmail(email, allowedEmail)) return false;
      continue;
    }

    if (X_PROVIDER_NAMES.has(provider)) {
      const data = identity.identity_data;
      if (!isRecord(data)) return false;
      const sub =
        typeof data.sub === "string"
          ? data.sub
          : typeof data.provider_id === "string"
            ? data.provider_id
            : null;
      if (!isAllowedXUserId(sub, allowedX)) return false;
      continue;
    }
  }

  return true;
}

export function allowGoogleSignInEnabled(): boolean {
  return process.env.ALLOW_GOOGLE_SIGNIN === "true";
}