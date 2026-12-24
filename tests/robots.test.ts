import { describe, expect, it } from "vitest";
import robots from "@/app/robots";

interface RobotsRule {
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
}

describe("src/app/robots.ts (spec AT-5)", () => {
  it("disallows all crawlers on / with no allow rules or sitemap", () => {
    const result = robots();
    expect(result).toBeDefined();

    const rules: RobotsRule[] = Array.isArray(result.rules)
      ? result.rules
      : [result.rules];

    const wildcardRule = rules.find((rule: RobotsRule) =>
      Array.isArray(rule.userAgent)
        ? rule.userAgent.includes("*")
        : rule.userAgent === "*",
    );

    expect(wildcardRule).toBeDefined();

    const disallowList = Array.isArray(wildcardRule!.disallow)
      ? wildcardRule!.disallow
      : [wildcardRule!.disallow];
    expect(disallowList).toContain("/");
    expect(wildcardRule!.allow).toBeUndefined();
    expect(result.sitemap).toBeUndefined();
  });
});
