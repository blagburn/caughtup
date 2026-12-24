/**
 * Public Supabase settings (URL + publishable key). No service-role key is
 * used anywhere in this slice. Throws when missing so callers fail closed.
 */
export function supabasePublicConfigured(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  return Boolean(url && publishableKey);
}

export function supabasePublicEnv(
  env: NodeJS.ProcessEnv = process.env,
): { url: string; publishableKey: string } {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    throw new Error("Supabase public env is not configured");
  }
  return { url, publishableKey };
}
