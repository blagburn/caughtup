import { redirect } from "next/navigation";
import { requireMatt } from "@/lib/auth/require-matt";
import { appUrl } from "@/lib/http";
import { editionHref, getLatestEdition, readHubEditions } from "@/lib/hub/editions";

// Rendered per request so the redirect uses the runtime APP_ORIGIN and the
// newest edition, not build-time values.
export const dynamic = "force-dynamic";

/**
 * `/` goes to the newest edition. No edition, a failed read, or a newest row
 * that fails parseEditionParams goes to the archive instead.
 */
export default async function Home() {
  const { supabase } = await requireMatt();
  const { rows, error } = await readHubEditions(supabase);
  const latest = error ? null : getLatestEdition(rows);
  const href = latest ? editionHref(latest) : null;
  redirect(appUrl(href ?? "/archive"));
}
