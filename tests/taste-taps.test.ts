import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Edition } from "@/components/edition/Edition";
import { StoryCard } from "@/components/edition/StoryCard";
import { TasteTaps, type EditionTasteContext } from "@/components/edition/TasteTaps";
import { toEditionView, type StoryView } from "@/lib/edition-view";
import fixture from "./fixtures/edition-b.json";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("TasteTaps UI (specs/taste-taps.md P1-P4)", () => {
  it("P1: every story with a payload key renders the taste group with two unpressed buttons", () => {
    const view = toEditionView(clone(fixture));
    const taste: EditionTasteContext = {
      date: "2026-11-24",
      slot: "evening",
      votes: {},
    };
    const html = renderToStaticMarkup(React.createElement(Edition, { view, theme: "gazette", taste }));

    // 13 stories in edition-b.json (3 front + 3 ai + 4 baseball + 2 markets + 1 people)
    expect(
      html.match(/role="group"[^>]*aria-label="Your taste for this story"/g) ??
        html.match(/aria-label="Your taste for this story"[^>]*role="group"/g),
    ).toHaveLength(13);
    expect(html.match(/class="ed-taste"/g)).toHaveLength(13);
    expect(html.match(/>More like this<\/button>/g)).toHaveLength(13);
    expect(html.match(/>Less like this<\/button>/g)).toHaveLength(13);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(26);
    expect(html).not.toContain('aria-pressed="true"');

    // Direct TasteTaps check: two type="button" buttons + aria-live="polite" region
    const direct = renderToStaticMarkup(
      React.createElement(TasteTaps, {
        date: "2026-11-24",
        slot: "evening",
        storyKey: "anthropic-first-day",
        initialVote: null,
      }),
    );
    expect(direct).toContain('class="ed-taste"');
    expect(direct).toContain('role="group"');
    expect(direct).toContain('aria-label="Your taste for this story"');
    expect(direct.match(/<button[^>]*type="button"/g)).toHaveLength(2);
    expect(direct).toContain('aria-live="polite"');
  });

  it("P2: stored 'more' or 'less' vote renders the matching button with aria-pressed='true' on first render", () => {
    const moreHtml = renderToStaticMarkup(
      React.createElement(TasteTaps, {
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        initialVote: "more",
      }),
    );
    expect(moreHtml).toMatch(/aria-pressed="true"[^>]*>More like this<\/button>/);
    expect(moreHtml).toMatch(/aria-pressed="false"[^>]*>Less like this<\/button>/);

    const lessHtml = renderToStaticMarkup(
      React.createElement(TasteTaps, {
        date: "2026-11-24",
        slot: "evening",
        storyKey: "apple-ai-agent",
        initialVote: "less",
      }),
    );
    expect(lessHtml).toMatch(/aria-pressed="false"[^>]*>More like this<\/button>/);
    expect(lessHtml).toMatch(/aria-pressed="true"[^>]*>Less like this<\/button>/);

    // Threaded through Edition: one more, one less, rest neutral
    const view = toEditionView(clone(fixture));
    const editionHtml = renderToStaticMarkup(
      React.createElement(Edition, {
        view,
        theme: "gazette",
        taste: {
          date: "2026-11-24",
          slot: "evening",
          votes: {
            "anthropic-first-day": "more",
            "apple-ai-agent": "less",
          },
        },
      }),
    );
    expect(editionHtml.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(editionHtml.match(/aria-pressed="false"/g)).toHaveLength(24);
  });

  it("P3: fallback-key stories (hasPayloadKey: false) render no taste taps", () => {
    const fallbackStory: StoryView = {
      key: "ai-0",
      hasPayloadKey: false,
      kicker: "Platforms",
      headline: "Story without a payload key",
      summary: "Summary text",
      why: "Why text",
      newSince: null,
      photo: null,
      sources: [],
    };
    const taste: EditionTasteContext = {
      date: "2026-11-24",
      slot: "evening",
      votes: { "ai-0": "more" },
    };

    const cardHtml = renderToStaticMarkup(
      React.createElement(StoryCard, {
        story: fallbackStory,
        variant: "grid",
        taste,
      }),
    );
    expect(cardHtml).not.toContain("ed-taste");
    expect(cardHtml).not.toContain("More like this");
    expect(cardHtml).not.toContain("Less like this");

    // Payload with one keyed story and one keyless story
    const mixedView = toEditionView({
      date: "2026-11-24",
      slot: "evening",
      sections: [
        {
          key: "ai",
          title: "AI & Tech",
          stories: [
            { key: "real-key", headline: "Has key" },
            { headline: "Missing key" },
          ],
        },
      ],
    });
    const mixedHtml = renderToStaticMarkup(
      React.createElement(Edition, { view: mixedView, theme: "gazette", taste }),
    );
    expect(mixedHtml.match(/class="ed-taste"/g)).toHaveLength(1);
    expect(mixedHtml.match(/>More like this<\/button>/g)).toHaveLength(1);
  });

  it("P4: renders labels with React escaping and uses no dangerouslySetInnerHTML or forbidden client imports in new files", () => {
    const story: StoryView = {
      key: "escape-check",
      hasPayloadKey: true,
      kicker: "<b>Kicker</b>",
      headline: "<script>alert(1)</script>",
      summary: '<img src=x onerror="alert(2)">',
      why: null,
      newSince: null,
      photo: null,
      sources: [],
    };
    const html = renderToStaticMarkup(
      React.createElement(StoryCard, {
        story,
        variant: "grid",
        taste: { date: "2026-11-24", slot: "evening", votes: {} },
      }),
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("More like this");
    expect(html).toContain("Less like this");

    const tasteTapsPath = path.join(REPO_ROOT, "src", "components", "edition", "TasteTaps.tsx");
    const tasteTapsSource = readFileSync(tasteTapsPath, "utf8");
    expect(tasteTapsSource).toMatch(/^["']use client["'];?/);
    expect(tasteTapsSource).not.toContain("dangerouslySetInnerHTML");
    expect(tasteTapsSource).not.toContain("@supabase/");
    expect(tasteTapsSource).not.toContain("db/taste-reader");
    expect(tasteTapsSource).not.toContain("db/publisher");

    const checkedFiles = [
      tasteTapsPath,
      path.join(REPO_ROOT, "src", "components", "edition", "StoryCard.tsx"),
      path.join(REPO_ROOT, "src", "components", "edition", "Edition.tsx"),
      path.join(REPO_ROOT, "src", "components", "edition", "FrontPage.tsx"),
      path.join(REPO_ROOT, "src", "components", "edition", "SectionBlock.tsx"),
      path.join(REPO_ROOT, "src", "app", "e", "[date]", "[slot]", "page.tsx"),
      path.join(REPO_ROOT, "src", "lib", "taste", "vote-input.ts"),
      path.join(REPO_ROOT, "src", "lib", "taste", "edition-story.ts"),
      path.join(REPO_ROOT, "src", "lib", "taste", "summary.ts"),
      path.join(REPO_ROOT, "src", "lib", "db", "taste-reader.ts"),
      path.join(REPO_ROOT, "src", "lib", "auth", "require-matt-api.ts"),
      path.join(REPO_ROOT, "src", "app", "api", "votes", "route.ts"),
      path.join(REPO_ROOT, "src", "app", "api", "taste", "route.ts"),
    ];
    for (const file of checkedFiles) {
      expect(readFileSync(file, "utf8"), file).not.toContain("dangerouslySetInnerHTML");
    }
  });
});
