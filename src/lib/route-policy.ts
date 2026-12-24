/**
 * Route classification for middleware (spec "Auth rules" 5).
 *
 * Public routes are exact matches (plus one trailing slash) after dot-segment
 * normalization. Prefix tricks (`/signinX`, `/api/editions-admin`) and case
 * variants are NOT public.
 */

export type RouteClass = "public" | "page" | "api";

const PUBLIC_PATHS: readonly string[] = [
  "/signin",
  "/demo",
  "/auth/callback",
  "/auth/google",
  "/auth/x",
  "/api/editions",
  "/api/taste",
  "/api/config",
];

function normalizePath(pathname: string): string {
  const withoutQuery = pathname.split(/[?#]/, 1)[0] ?? "";
  const out: string[] = [];
  for (const segment of withoutQuery.split("/").slice(1)) {
    if (segment === "..") {
      out.pop();
    } else if (segment !== ".") {
      out.push(segment);
    }
  }
  return `/${out.join("/")}`;
}

export function classifyPath(pathname: string): RouteClass {
  const normalized = normalizePath(pathname);

  for (const publicPath of PUBLIC_PATHS) {
    if (normalized === publicPath || normalized === `${publicPath}/`) {
      return "public";
    }
  }

  if (normalized === "/api" || normalized.startsWith("/api/")) {
    return "api";
  }

  return "page";
}
