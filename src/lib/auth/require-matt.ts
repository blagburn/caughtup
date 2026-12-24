import type { SupabaseClient, User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { isAllowedReader, readerAuthConfigured } from "@/lib/allowlist-user";
import { appUrl } from "@/lib/http";
import { createClient } from "@/lib/supabase/server";

/**
 * Server-side gate for every data read (spec "Auth rules" 6). Re-validates the
 * session with Supabase (`getUser()`, never `getSession()` alone) and re-checks
 * the allowlist, independently of middleware. Redirects to /signin otherwise.
 */
export async function requireMatt(): Promise<{
  supabase: SupabaseClient;
  user: User;
}> {
  const signin = appUrl("/signin");

  if (!readerAuthConfigured()) {
    redirect(signin);
  }

  let supabase: SupabaseClient;
  let user: User | null = null;
  try {
    supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error) user = data.user;
  } catch {
    redirect(signin);
  }

  if (!user || !isAllowedReader(user)) {
    redirect(signin);
  }

  return { supabase, user };
}
