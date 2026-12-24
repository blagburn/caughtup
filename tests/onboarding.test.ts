import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import { readerHasConfiguredHandles } from "@/lib/reader-config/handles";
import { applyStarterExamples } from "@/lib/reader-config/starter-examples";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("onboarding", () => {
  it("OB1 shows setup banner when no handles are configured", async () => {
    const { PersonalizeSetupBanner } = await import("@/components/hub/PersonalizeSetupBanner");
    expect(readerHasConfiguredHandles(DEFAULT_READER_CONFIG)).toBe(false);
    const html = renderToStaticMarkup(React.createElement(PersonalizeSetupBanner, { show: true }));
    expect(html).toContain('href="/onboarding"');
    expect(html).toContain("Personalize your edition");
  });

  it("OB2 renders three onboarding steps", async () => {
    const { OnboardingWizard } = await import("@/components/hub/OnboardingWizard");
    const html = renderToStaticMarkup(
      React.createElement(OnboardingWizard, { initial: DEFAULT_READER_CONFIG }),
    );
    expect(html).toContain("Sections &amp; sources");
    expect(html).toContain("Voice &amp; schedule");
    expect(html).toContain("Newspaper look");
    expect(html).toContain("Fill starter examples");
    expect(html).toContain("Continue");
  });

  it("OB3 starter examples populate handles", () => {
    const filled = applyStarterExamples(DEFAULT_READER_CONFIG);
    expect(readerHasConfiguredHandles(filled)).toBe(true);
    expect(filled.sections.find((s) => s.id === "front")?.xHandles.length).toBeGreaterThan(0);
  });

  it("OB4 mini preview reflects theme selection markup", async () => {
    const { MiniNewspaperPreview } = await import("@/components/hub/MiniNewspaperPreview");
    const html = renderToStaticMarkup(
      React.createElement(MiniNewspaperPreview, { styleMode: "ledger", readingTheme: "dark" }),
    );
    expect(html).toContain('data-edition-theme="ledger"');
    expect(html).toContain('data-reading-theme="dark"');
  });
});