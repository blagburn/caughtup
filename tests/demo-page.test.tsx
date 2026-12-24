import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEMO_THEME_QUERY_KEY } from "@/lib/demo/theme-param";
import { classifyPath } from "@/lib/route-policy";
import { EDITION_THEME_IDS } from "@/lib/edition-themes/types";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

vi.mock("server-only", () => ({}));

vi.mock("@/components/demo/DemoEdition", () => ({
  DemoEdition: ({
    initialTheme,
  }: {
    initialTheme: string;
  }) => <div data-testid="demo-edition" data-theme={initialTheme} />,
}));

import DemoPage, { metadata } from "@/app/demo/page";

describe("/demo page", () => {
  it("is classified as a public route", () => {
    expect(classifyPath("/demo")).toBe("public");
    expect(classifyPath("/demo/")).toBe("public");
    expect(classifyPath("/demo/evil")).toBe("page");
  });

  it("sets OpenGraph-friendly metadata", () => {
    expect(metadata.title).toBe("caughtUp — Live Demo Edition");
    expect(metadata.description).toMatch(/sample newspaper/i);
    expect(metadata.openGraph?.title).toBe(metadata.title);
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("passes theme from ?theme= to DemoEdition for each canonical theme", async () => {
    for (const theme of EDITION_THEME_IDS) {
      const element = await DemoPage({
        searchParams: Promise.resolve({ theme }),
      });
      const html = renderToStaticMarkup(element);
      expect(html).toContain(`data-theme="${theme}"`);
    }
  });

  it("defaults to magazine when theme param is missing or invalid", async () => {
    for (const params of [{}, { theme: "bogus" }]) {
      const element = await DemoPage({
        searchParams: Promise.resolve(params),
      });
      const html = renderToStaticMarkup(element);
      expect(html).toContain('data-theme="magazine"');
    }
  });

  it("DemoBar lists all four theme labels", () => {
    const barPath = path.join(REPO_ROOT, "src", "components", "demo", "DemoBar.tsx");
    const source = readFileSync(barPath, "utf8");
    expect(source).toContain("Magazine");
    expect(source).toContain("Broadsheet");
    expect(source).toContain("Gazette");
    expect(source).toContain("Ledger");
    expect(source).toContain(DEMO_THEME_QUERY_KEY);
  });
});