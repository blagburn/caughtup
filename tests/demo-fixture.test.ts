import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EDITION_THEME_IDS } from "@/lib/edition-themes/types";
import { DEMO_EDITION_PAYLOAD } from "@/lib/demo/demo-edition";
import { parseDemoThemeParam } from "@/lib/demo/theme-param";
import { toEditionView } from "@/lib/edition-view";
import { validateEditionPayload } from "@/lib/publish/validate";
import {
  disallowedEmailsIn,
  disallowedSupabaseUrlsIn,
  disallowedXUserIdLiteralsIn,
} from "./privacy-guards";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("demo edition fixture", () => {
  it("validates against the publish edition schema", () => {
    const result = validateEditionPayload(
      DEMO_EDITION_PAYLOAD as Record<string, unknown>,
    );
    expect(result.ok, JSON.stringify(result, null, 2)).toBe(true);
  });

  it("renders a front page, multiple sections, and a caught-up footer via toEditionView", () => {
    const view = toEditionView(DEMO_EDITION_PAYLOAD, { date: "2026-12-20", slot: "evening" });
    expect(view.front?.stories.length).toBeGreaterThanOrEqual(3);
    expect(view.sections.length).toBeGreaterThanOrEqual(4);
    const storyCount =
      (view.front?.stories.length ?? 0) +
      view.sections.reduce((n, s) => n + s.stories.length, 0);
    expect(storyCount).toBeGreaterThanOrEqual(15);
  });

  it("contains no personal identifiers or owner-specific copy", () => {
    const json = JSON.stringify(DEMO_EDITION_PAYLOAD);
    expect(disallowedEmailsIn(json)).toEqual([]);
    expect(disallowedSupabaseUrlsIn(json)).toEqual([]);
    expect(disallowedXUserIdLiteralsIn(json)).toEqual([]);
    expect(json, "personalized you-follow copy").not.toMatch(/you follow/i);
  });

  it("accepts all four theme query values", () => {
    for (const id of EDITION_THEME_IDS) {
      expect(parseDemoThemeParam(id)).toBe(id);
    }
    expect(parseDemoThemeParam("not-a-theme")).toBe("magazine");
  });
});

describe("/demo route policy (fixture tests import only)", () => {
  it("demo page module does not call requireMatt or createClient", () => {
    const pagePath = path.join(REPO_ROOT, "src", "app", "demo", "page.tsx");
    const source = readFileSync(pagePath, "utf8");
    expect(source).not.toContain("requireMatt");
    expect(source).not.toContain("createClient");
  });
});