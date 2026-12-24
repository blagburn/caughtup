import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

interface HeaderItem {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: HeaderItem[];
}

describe("next.config.ts security & noindex headers (spec AT-5 & Slice 2 spec E)", () => {
  it("configures base security headers on /:path* without a duplicate HTML CSP, and static CSP on middleware-excluded static routes", async () => {
    expect(typeof nextConfig.headers).toBe("function");

    const rules = (await nextConfig.headers!()) as HeaderRule[];
    const catchAllRule = rules.find(
      (rule: HeaderRule) => rule.source === "/:path*",
    );
    expect(catchAllRule).toBeDefined();

    const byKey = new Map<string, string>(
      catchAllRule!.headers.map((h: HeaderItem) => [
        h.key.toLowerCase(),
        h.value,
      ]),
    );

    expect(byKey.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(byKey.get("referrer-policy")).toBe("no-referrer");
    expect(byKey.get("x-content-type-options")).toBe("nosniff");
    expect(byKey.get("x-frame-options")).toBe("DENY");
    expect(byKey.get("permissions-policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
    expect(byKey.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
    // Spec E: next.config must not emit a second CSP header on HTML responses.
    expect(byKey.has("content-security-policy")).toBe(false);

    // Static assets skipped by middleware receive the static restrictive CSP.
    // Gate N1: `:path+`, not `:path*`, so bare /_next/static (which middleware
    // does run on) never gets a second CSP from here.
    expect(rules.some((r: HeaderRule) => r.source === "/_next/static/:path*")).toBe(false);
    for (const staticSource of [
      "/_next/static/:path+",
      "/_next/image",
      "/favicon.ico",
      "/robots.txt",
    ]) {
      const rule = rules.find((r: HeaderRule) => r.source === staticSource);
      expect(rule, `Expected static CSP rule for ${staticSource}`).toBeDefined();
      const cspHeader = rule!.headers.find(
        (h: HeaderItem) => h.key.toLowerCase() === "content-security-policy",
      );
      expect(cspHeader, staticSource).toBeDefined();
      expect(cspHeader!.value).toContain("frame-ancestors 'none'");
    }
  });
});
