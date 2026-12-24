/** Sign-in method label from `user.app_metadata.provider`. */
export function signInMethodLabel(provider: unknown): string {
  if (provider === "google") return "Google";
  if (provider === "email") return "Email link";
  if (provider === "x" || provider === "twitter") return "X";
  return "Signed in";
}

/** The parts of a Supabase user the hub renders. A real Supabase User fits. */
export interface HubUser {
  email?: string;
  app_metadata?: { provider?: string };
}

/** One letter for the account monogram: the first letter of the email. */
export function accountMonogram(email: string | undefined): string {
  const first = typeof email === "string" ? Array.from(email.trim())[0] : undefined;
  return first ? first.toUpperCase() : "?";
}
