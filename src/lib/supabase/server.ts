import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { authCookieOptions } from "@/lib/supabase/cookie-options";
import { supabasePublicEnv } from "@/lib/supabase/env";

/**
 * Supabase client bound to the request's auth cookies, for server components,
 * server actions, and route handlers. Queries run as the signed-in user, so
 * RLS applies.
 *
 * appendPkceFlowIdToRedirects makes the SDK add `sb_flow_id=<flowId>` to every
 * PKCE redirect it builds, so /auth/callback can exchange each code with its
 * own flow's verifier (specs/signin-wording-cleanup.md C).
 */
export async function createClient(): Promise<SupabaseClient> {
  const { url, publishableKey } = supabasePublicEnv();
  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    auth: { experimental: { appendPkceFlowIdToRedirects: true } },
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      // The cache headers @supabase/ssr passes as the second argument cannot
      // be set through the cookie store; route handlers that write auth
      // cookies (the /auth/callback redirect) set NO_STORE_HEADERS themselves.
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server components cannot write cookies; middleware refreshes the
          // session on every protected request, so this is safe to ignore.
        }
      },
    },
  });
}
