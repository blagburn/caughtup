import demoPayload from "@/lib/demo/demo-edition.json";

/** Static sample edition for the public /demo route (no DB, no network). */
export const DEMO_EDITION_PAYLOAD: unknown = demoPayload;

export const DEMO_GITHUB_URL = "https://github.com/blagburn/caughtup";

/** Matches the Deploy with Vercel button in README.md */
export const DEMO_VERCEL_DEPLOY_URL =
  "https://vercel.com/new/clone?repository-url=https://github.com/blagburn/caughtup&env=NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,ALLOWED_EMAIL,APP_ORIGIN,CAUGHTUP_PUBLISH_TOKEN,CAUGHTUP_PUBLISHER_DB_URL&envDescription=Required%20server%20and%20Supabase%20settings%20(see%20README)&project-name=caughtup&repository-name=caughtup";