import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditionPhoto } from "@/components/edition/EditionPhoto";
import { LeadPhoto } from "@/components/edition/LeadPhoto";
import { StoryCard } from "@/components/edition/StoryCard";
import type { PhotoView, StoryView } from "@/lib/edition-view";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function extractImgTags(html: string): string[] {
  return html.match(/<img\b[^>]*>/g) ?? [];
}

function assertNoInlineHandlers(html: string): void {
  expect(html).not.toMatch(/\sonerror\s*=/i);
  expect(html).not.toMatch(/\sonclick\s*=/i);
  expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
  expect(html).not.toMatch(/<script\b/i);
  expect(html).not.toContain("dangerouslySetInnerHTML");
}

const LEAD_PHOTO: PhotoView = {
  url: "https://pbs.twimg.com/media/Fixture_Lead-01.jpg?format=jpg&name=large",
  caption: "The opening bell, with the ticker on the big board for the first time.",
  sourceUrl: "https://x.com/markets_desk/status/1861000000000000001",
};

const THUMB_PHOTO: PhotoView = {
  url: "https://pbs.twimg.com/media/Fixture_Side-01.jpg?format=jpg&name=large",
  caption: "Traders on the exchange floor watching the close below 50,000.",
  sourceUrl: "https://x.com/markets_desk/status/1861000000000000004",
};

function makeStory(overrides: Partial<StoryView> = {}): StoryView {
  return {
    key: "sample-story",
    hasPayloadKey: true,
    kicker: "Markets",
    headline: "Dow falls 1,100 and closes below 50,000",
    summary: "The Dow closed below 50,000 for the first time since June.",
    why: "Biggest market move of the week.",
    newSince: null,
    photo: THUMB_PHOTO,
    sources: [
      {
        href: "https://x.com/markets_desk/status/1861000000000000004",
        label: "@markets_desk · Dow closes at 49,812",
      },
    ],
    ...overrides,
  };
}

describe("EditionPhoto and LeadPhoto SSR attributes (AT-4, AT-5, AT-7, AT-9)", () => {
  it("renders EditionPhoto lead variant with eager loading, no-referrer, caption alt, linked figcaption, and no inline handlers", () => {
    const html = renderToStaticMarkup(
      React.createElement(EditionPhoto, {
        photo: LEAD_PHOTO,
        variant: "lead",
        headline: "Anthropic's first day: up 34%, closed up 17%",
      }),
    );

    expect(html).toContain('<figure class="ed-photo"');
    const imgs = extractImgTags(html);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('class="ed-photo-img"');
    expect(imgs[0]).toContain(`src="${esc(LEAD_PHOTO.url)}"`);
    expect(imgs[0]).toContain(`alt="${esc(LEAD_PHOTO.caption!)}"`);
    expect(imgs[0]).toContain('loading="eager"');
    expect(imgs[0]).toMatch(/\breferrerpolicy="no-referrer"/i);
    expect(html).toContain(
      `<figcaption class="ed-photo-caption"><a href="${esc(LEAD_PHOTO.sourceUrl!)}" target="_blank" rel="noopener noreferrer">${esc(LEAD_PHOTO.caption!)}</a></figcaption>`,
    );
    assertNoInlineHandlers(html);
  });

  it("renders EditionPhoto lead variant with unlinked caption when sourceUrl is null, and headline alt with no figcaption when caption is null", () => {
    const unlinked = renderToStaticMarkup(
      React.createElement(EditionPhoto, {
        photo: { ...LEAD_PHOTO, sourceUrl: null },
        variant: "lead",
        headline: "Lead headline",
      }),
    );
    expect(unlinked).toContain(`<figcaption class="ed-photo-caption">${esc(LEAD_PHOTO.caption!)}</figcaption>`);
    expect(unlinked).not.toContain("<a ");
    assertNoInlineHandlers(unlinked);

    const noCaption = renderToStaticMarkup(
      React.createElement(EditionPhoto, {
        photo: { ...LEAD_PHOTO, caption: null },
        variant: "lead",
        headline: "Lead headline fallback",
      }),
    );
    const imgs = extractImgTags(noCaption);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('alt="Lead headline fallback"');
    expect(noCaption).not.toContain('alt=""');
    expect(noCaption).not.toContain("<figcaption");
    expect(noCaption).not.toContain("<a ");
    assertNoInlineHandlers(noCaption);
  });

  it("renders EditionPhoto thumb variant with lazy loading, no-referrer, caption or headline alt, no figcaption, and no inline handlers", () => {
    const withCaption = renderToStaticMarkup(
      React.createElement(EditionPhoto, {
        photo: THUMB_PHOTO,
        variant: "thumb",
        headline: "Thumb headline",
      }),
    );
    expect(withCaption).toContain('class="ed-thumb"');
    expect(withCaption).not.toContain("<figcaption");
    expect(withCaption).not.toContain("<a ");
    const imgs = extractImgTags(withCaption);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('class="ed-thumb-img"');
    expect(imgs[0]).toContain(`src="${esc(THUMB_PHOTO.url)}"`);
    expect(imgs[0]).toContain(`alt="${esc(THUMB_PHOTO.caption!)}"`);
    expect(imgs[0]).toContain('loading="lazy"');
    expect(imgs[0]).toMatch(/\breferrerpolicy="no-referrer"/i);
    assertNoInlineHandlers(withCaption);

    const withoutCaption = renderToStaticMarkup(
      React.createElement(EditionPhoto, {
        photo: { ...THUMB_PHOTO, caption: null },
        variant: "thumb",
        headline: "Thumb headline fallback",
      }),
    );
    const fallbackImgs = extractImgTags(withoutCaption);
    expect(fallbackImgs).toHaveLength(1);
    expect(fallbackImgs[0]).toContain('alt="Thumb headline fallback"');
    expect(withoutCaption).not.toContain('alt=""');
    expect(withoutCaption).not.toContain("<figcaption");
    assertNoInlineHandlers(withoutCaption);
  });

  it("renders LeadPhoto with eager loading, no-referrer, headline alt fallback, and no inline handlers", () => {
    const withCaption = renderToStaticMarkup(
      React.createElement(LeadPhoto, {
        photo: LEAD_PHOTO,
        headline: "Lead headline",
      }),
    );
    const imgs = extractImgTags(withCaption);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('class="ed-photo-img"');
    expect(imgs[0]).toContain('loading="eager"');
    expect(imgs[0]).toMatch(/\breferrerpolicy="no-referrer"/i);
    expect(imgs[0]).toContain(`alt="${esc(LEAD_PHOTO.caption!)}"`);
    expect(withCaption).toContain("<figcaption");
    assertNoInlineHandlers(withCaption);

    const noCaption = renderToStaticMarkup(
      React.createElement(LeadPhoto, {
        photo: { ...LEAD_PHOTO, caption: null },
        headline: "Lead headline fallback",
      }),
    );
    const noCapImgs = extractImgTags(noCaption);
    expect(noCapImgs).toHaveLength(1);
    expect(noCapImgs[0]).toContain('alt="Lead headline fallback"');
    expect(noCaption).not.toContain("<figcaption");
    assertNoInlineHandlers(noCaption);
  });
});

describe("StoryCard thumbnail rendering and client boundary guards (AT-5, AT-7, AT-9)", () => {
  it("renders thumbnails inside side and grid StoryCards, omits them on lead or photo-less cards, and emits no inline handlers", () => {
    for (const variant of ["side", "grid"] as const) {
      const html = renderToStaticMarkup(
        React.createElement(StoryCard, {
          story: makeStory(),
          variant,
        }),
      );
      expect(html, variant).toContain('class="ed-thumb"');
      expect(html, variant).not.toContain("<figcaption");
      expect(html.indexOf("ed-thumb"), variant).toBeLessThan(html.indexOf('class="ed-kicker"'));
      const imgs = extractImgTags(html);
      expect(imgs, variant).toHaveLength(1);
      expect(imgs[0], variant).toContain('class="ed-thumb-img"');
      expect(imgs[0], variant).toContain('loading="lazy"');
      expect(imgs[0], variant).toMatch(/\breferrerpolicy="no-referrer"/i);
      expect(imgs[0], variant).toContain(`alt="${esc(THUMB_PHOTO.caption!)}"`);
      assertNoInlineHandlers(html);

      const noPhotoHtml = renderToStaticMarkup(
        React.createElement(StoryCard, {
          story: makeStory({ photo: null }),
          variant,
        }),
      );
      expect(noPhotoHtml, `${variant} no photo`).not.toContain("<img");
      expect(noPhotoHtml, `${variant} no photo`).not.toContain("<figure");
      expect(noPhotoHtml, `${variant} no photo`).not.toContain("ed-photo");
      expect(noPhotoHtml, `${variant} no photo`).not.toContain("ed-thumb");
      assertNoInlineHandlers(noPhotoHtml);
    }

    const leadCardHtml = renderToStaticMarkup(
      React.createElement(StoryCard, {
        story: makeStory({ photo: LEAD_PHOTO }),
        variant: "lead",
      }),
    );
    expect(leadCardHtml).not.toContain("<img");
    expect(leadCardHtml).not.toContain("ed-thumb");
    assertNoInlineHandlers(leadCardHtml);
  });

  it("keeps EditionPhoto as a client component without fetch or dangerouslySetInnerHTML, and keeps StoryCard and Edition as server components", () => {
    const editionPhotoPath = path.join(REPO_ROOT, "src", "components", "edition", "EditionPhoto.tsx");
    const leadPhotoPath = path.join(REPO_ROOT, "src", "components", "edition", "LeadPhoto.tsx");
    const storyCardPath = path.join(REPO_ROOT, "src", "components", "edition", "StoryCard.tsx");
    const editionPath = path.join(REPO_ROOT, "src", "components", "edition", "Edition.tsx");

    const editionPhotoSource = readFileSync(editionPhotoPath, "utf8");
    expect(editionPhotoSource).toMatch(/^["']use client["'];?/);
    expect(editionPhotoSource).not.toContain("dangerouslySetInnerHTML");
    expect(editionPhotoSource).not.toMatch(/\bfetch\s*\(/);
    expect(editionPhotoSource).not.toContain("next/image");

    const storyCardSource = readFileSync(storyCardPath, "utf8");
    const editionSource = readFileSync(editionPath, "utf8");
    expect(storyCardSource).not.toMatch(/^["']use client["']/m);
    expect(editionSource).not.toMatch(/^["']use client["']/m);

    for (const filePath of [leadPhotoPath, storyCardPath, editionPath]) {
      expect(readFileSync(filePath, "utf8"), filePath).not.toContain("dangerouslySetInnerHTML");
    }
  });
});
