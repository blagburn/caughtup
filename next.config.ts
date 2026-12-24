import type { NextConfig } from "next";
import { STATIC_CSP } from "./src/lib/csp";
import { SECURITY_HEADERS } from "./src/lib/security-headers";

/*
 * The CSP is not set here for pages: middleware sets the per-request nonce
 * policy (and API_CSP on /api/*), so an HTML response carries exactly one
 * Content-Security-Policy header. Only the static paths middleware skips get
 * STATIC_CSP from here (slice 2 spec E).
 */
const STATIC_SOURCES = [
  "/_next/static/:path+",
  "/_next/image",
  "/favicon.ico",
  "/robots.txt",
] as const;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Next's built-in trailing-slash 308 is sent without the headers below, so
  // let those requests reach middleware instead (which sets them).
  skipTrailingSlashRedirect: true,
  async headers() {
    return [
      {
        // Every response, including 404s, redirects, /robots.txt and /api/*.
        source: "/:path*",
        headers: SECURITY_HEADERS.map(({ key, value }) => ({ key, value })),
      },
      ...STATIC_SOURCES.map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: STATIC_CSP }],
      })),
    ];
  },
};

export default nextConfig;
