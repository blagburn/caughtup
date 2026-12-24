import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { authCookieOptions } from "@/lib/supabase/cookie-options";
import { supabasePublicEnv } from "@/lib/supabase/env";

/**
 * The narrow slice of the Supabase auth client that middleware relies on.
 * Middleware must use the server-validated `getUser()`, never `getSession()`.
 */
export interface MiddlewareSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id?: string; email?: string } | null };
      error: unknown;
    }>;
    signOut: () => Promise<{ error: unknown }>;
    /**
     * Exists on the real client but is typed `unknown` so it cannot be called
     * from middleware: only the server-validated getUser() is trusted.
     */
    getSession?: unknown;
  };
}

/**
 * Supabase client for middleware. Cookie writes (token refresh, sign-out) are
 * applied to the incoming request (so downstream server code sees them) and to
 * `res`, which middleware uses as the cookie carrier for its final response.
 * The no-cache headers @supabase/ssr sends with those writes go onto `res` too.
 */
export function createMiddlewareClient(
  req: NextRequest,
  res: NextResponse,
): MiddlewareSupabaseClient {
  const { url, publishableKey } = supabasePublicEnv();

  return createServerClient(url, publishableKey, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value, options } of cookiesToSet) {
          try {
            req.cookies.set(name, value);
          } catch {
            // Edge may reject mutating the incoming request; response cookies still apply.
          }
          res.cookies.set(name, value, options);
        }
        for (const [key, value] of Object.entries(headers ?? {})) {
          res.headers.set(key, value);
        }
      },
    },
  });
}
