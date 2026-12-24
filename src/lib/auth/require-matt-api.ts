import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  isAllowedReader,
  readerAuthConfigured,
} from "@/lib/allowlist-user";
import { parseAppOrigin } from "@/lib/http";
import { createClient } from "@/lib/supabase/server";

/**
 * JSON variant of requireMatt() for cookie-session API routes
 * (specs/taste-taps.md "POST /api/votes contract" steps 1-2).
 *
 * Checks, in order: config present (fail closed, 403) -> Origin equals
 * APP_ORIGIN (403, before any Supabase call) -> `getUser()` re-validates the
 * session with Supabase (never `getSession()` alone; no user is 401) ->
 * allowlist (403). Never logs anything.
 */

export type RequireMattApiResult =
  | { ok: true; supabase: SupabaseClient; user: User }
  | { ok: false; status: 401; error: "unauthorized" }
  | { ok: false; status: 403; error: "forbidden" };

const FORBIDDEN = { ok: false, status: 403, error: "forbidden" } as const;
const UNAUTHORIZED = { ok: false, status: 401, error: "unauthorized" } as const;

export async function requireMattApi(request: Request): Promise<RequireMattApiResult> {
  const appOrigin = parseAppOrigin(process.env.APP_ORIGIN);
  if (!readerAuthConfigured({ appOrigin: appOrigin ?? undefined }) || appOrigin === null) {
    return FORBIDDEN;
  }

  const origin = request.headers.get("origin");
  if (origin === null || origin !== appOrigin) return FORBIDDEN;

  let supabase: SupabaseClient;
  let user: User | null = null;
  try {
    supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error) user = data.user;
  } catch {
    return UNAUTHORIZED;
  }

  if (!user) return UNAUTHORIZED;
  if (!isAllowedReader(user)) return FORBIDDEN;

  return { ok: true, supabase, user };
}
