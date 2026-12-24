import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import fixture from "./fixtures/edition-b.json";

class RedirectSignal extends Error {
  public readonly location: string;
  constructor(location: string) {
    super(`NEXT_REDIRECT:${location}`);
    this.location = location;
  }
}

class NotFoundSignal extends Error {
  constructor() {
    super("NEXT_NOT_FOUND");
  }
}

const { createClientMock, redirectMock, notFoundMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  redirectMock: vi.fn((url: string): never => {
    throw new RedirectSignal(url);
  }),
  notFoundMock: vi.fn((): never => {
    throw new NotFoundSignal();
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: createClientMock,
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
  notFound: notFoundMock,
}));

import { LEGACY_GAZETTE_STYLE_MODE } from "@/lib/edition-themes/types";
import EditionPage from "@/app/e/[date]/[slot]/page";
import { TEST_APP_ORIGIN } from "./publish-fixtures";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_SOURCE_PATH = path.join(REPO_ROOT, "src", "app", "e", "[date]", "[slot]", "page.tsx");
const ALLOWED_EMAIL = "owner@example.com";

type Json = Record<string, unknown>;

interface EditionRowStub {
  id: string;
  date: string;
  slot: string;
  style: string;
  payload: unknown;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** React's text/attribute escaping, so expectations can be written as plain text. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function row(payload: unknown, style = "B"): EditionRowStub {
  return { id: "ed-1", date: "2026-11-24", slot: "evening", style, payload };
}

const FIXTURE_USER_ID = "11111111-1111-4111-8111-111111111111";

const DEFAULT_READER_CONFIG_ROW = {
  id: "default",
  sections: [
    { id: "front", label: "Front Page", enabled: true, xHandles: [], storyCap: 5 },
    { id: "ai", label: "AI & Tech", enabled: true, xHandles: [], storyCap: 4 },
    { id: "baseball", label: "Baseball", enabled: true, xHandles: [], storyCap: 4 },
    { id: "faith", label: "Faith", enabled: true, xHandles: [], storyCap: 4 },
    { id: "markets", label: "Markets", enabled: true, xHandles: [], storyCap: 4 },
    { id: "people", label: "Your People", enabled: true, xHandles: [], storyCap: 4 },
  ],
  never_miss_handles: [] as string[],
  schedule_slots: ["morning", "evening"],
  timezone: "America/Chicago",
  style_mode: "gazette",
  reading_theme: "system",
  muted_topics: [] as string[],
  editors_note: "",
};

function setupFakeSupabase(options: {
  userEmail: string | null;
  userId?: string;
  result?: { data: EditionRowStub | null; error: unknown };
  votesResult?: { data: Array<{ story_key: string; vote: string }> | null; error: unknown };
  votesRejects?: unknown;
  adjacentRows?: EditionRowStub[];
  readerConfig?: { data: Record<string, unknown> | null; error: unknown };
}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const editionsBuilder = {
    select(columns: string) {
      calls.push(["select", columns]);
      return editionsBuilder;
    },
    eq(column: string, value: unknown) {
      calls.push(["eq", column, value]);
      return editionsBuilder;
    },
    or(filter: string) {
      calls.push(["or", filter]);
      return editionsBuilder;
    },
    order() { return editionsBuilder; },
    limit() { return editionsBuilder; },
    then(resolve: (value: { data: EditionRowStub[]; error: null }) => unknown, reject: (reason: unknown) => unknown) {
      return Promise.resolve({ data: options.adjacentRows ?? [], error: null }).then(resolve, reject);
    },
    async maybeSingle() {
      calls.push(["maybeSingle"]);
      return options.result ?? { data: null, error: null };
    },
  };
  const votesBuilder = {
    select(columns: string) {
      calls.push(["select", columns]);
      return votesBuilder;
    },
    eq(column: string, value: unknown) {
      calls.push(["eq", column, value]);
      return votesBuilder;
    },
    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: (
        value: { data: Array<{ story_key: string; vote: string }> | null; error: unknown },
      ) => TResult1 | PromiseLike<TResult1>,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      const result =
        options.votesRejects !== undefined
          ? Promise.reject(options.votesRejects)
          : Promise.resolve(options.votesResult ?? { data: [], error: null });
      return result.then(onfulfilled, onrejected);
    },
  };
  const readerConfigBuilder = {
    select(columns: string) {
      calls.push(["select", columns]);
      return readerConfigBuilder;
    },
    eq(column: string, value: unknown) {
      calls.push(["eq", column, value]);
      return readerConfigBuilder;
    },
    async maybeSingle() {
      calls.push(["maybeSingle", "reader_config"]);
      return options.readerConfig ?? { data: DEFAULT_READER_CONFIG_ROW, error: null };
    },
  };
  const fromMock = vi.fn((table: string) => {
    calls.push(["from", table]);
    if (table === "taste_votes") return votesBuilder;
    if (table === "reader_config") return readerConfigBuilder;
    return editionsBuilder;
  });

  createClientMock.mockResolvedValue({
    auth: {
      getUser: vi.fn(async () => ({
        data: {
          user: options.userEmail
            ? { id: options.userId ?? FIXTURE_USER_ID, email: options.userEmail }
            : null,
        },
        error: options.userEmail ? null : new Error("no session"),
      })),
    },
    from: fromMock,
  });

  return { fromMock, calls };
}

async function renderEdition(
  payload: unknown,
  style = "B",
  params = { date: "2026-11-24", slot: "evening" },
): Promise<string> {
  setupFakeSupabase({ userEmail: ALLOWED_EMAIL, result: { data: row(payload, style), error: null } });
  const element = await EditionPage({ params: Promise.resolve(params) });
  return renderToStaticMarkup(element);
}

function fixturePayload(): Json & { sections: Array<Json & { stories: Json[] }> } {
  return clone(fixture) as never;
}

function extractImgTags(html: string): string[] {
  return html.match(/<img\b[^>]*>/g) ?? [];
}

function extractArticles(html: string): string[] {
  return html.match(/<article\b[\s\S]*?<\/article>/g) ?? [];
}

function stripAllPhotos(payload: Json & { sections: Array<Json & { stories: Json[] }> }): void {
  for (const section of payload.sections) {
    for (const story of section.stories) {
      delete story.photo;
    }
  }
}

describe("/e/[date]/[slot] edition themes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("CL1: taste_votes read filters by the signed-in user and the edition", async () => {
    for (const userId of [
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ]) {
      const fake = setupFakeSupabase({
        userEmail: ALLOWED_EMAIL,
        userId,
        result: { data: row(fixturePayload()), error: null },
      });
      await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) });
      const start = fake.calls.findIndex((call) => call[0] === "from" && call[1] === "taste_votes");
      expect(start, userId).toBeGreaterThan(-1);
      const voteRead = fake.calls.slice(start);
      expect(voteRead, userId).toContainEqual(["eq", "edition_id", "ed-1"]);
      expect(voteRead, userId).toContainEqual(["eq", "user_id", userId]);
      expect(voteRead.filter((call) => call[0] === "eq" && call[1] === "user_id"), userId).toEqual([
        ["eq", "user_id", userId],
      ]);
    }
  });

  it("renders data-edition-theme from reader_config style_mode", async () => {
    const html = renderToStaticMarkup(
      await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }),
    );
    expect(html).toContain('data-edition-theme="gazette"');
  });

  it("maps legacy gazette style_mode alias to gazette theme", async () => {
    setupFakeSupabase({
      userEmail: ALLOWED_EMAIL,
      result: { data: row(fixturePayload()), error: null },
      readerConfig: {
        data: { ...DEFAULT_READER_CONFIG_ROW, style_mode: LEGACY_GAZETTE_STYLE_MODE },
        error: null,
      },
    });
    const html = renderToStaticMarkup(
      await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }),
    );
    expect(html).toContain('data-edition-theme="gazette"');
  });

  it("EP5 keeps the existing edition content and server user vote filter", async () => {
    const fake = setupFakeSupabase({ userEmail: ALLOWED_EMAIL, userId: "server-reader-id", result: { data: row(fixturePayload()), error: null } });
    const html = renderToStaticMarkup(await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }));
    expect(html).toContain(esc("Anthropic's first day: up 34%, closed up 17%"));
    expect(html).toContain(esc("You're caught up."));
    const start = fake.calls.findIndex((call) => call[0] === "from" && call[1] === "taste_votes");
    expect(fake.calls.slice(start)).toContainEqual(["eq", "user_id", "server-reader-id"]);
    expect(fake.calls.slice(start)).toContainEqual(["eq", "edition_id", "ed-1"]);
  });

  it("EP1 threads the previous hop and pager through the edition page below the footer", async () => {
    setupFakeSupabase({ userEmail: ALLOWED_EMAIL, result: { data: row(fixturePayload()), error: null }, adjacentRows: [
      { ...row({}), id: "previous", date: "2026-11-24", slot: "morning" },
      row(fixturePayload()),
      { ...row({}), id: "next", date: "2026-11-25", slot: "morning" },
    ] });
    const html = renderToStaticMarkup(await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }));
    expect(html).toContain('href="/archive"');
    expect(html).toContain('href="/e/2026-11-24/morning"');
    expect(html).toContain('href="/e/2026-11-25/morning"');
    expect(html.indexOf("All editions")).toBeGreaterThan(html.indexOf(esc("You're caught up.")));
    expect(html).toContain("<details");
  });

  it("queries the edition exactly as before, then reads own taste_votes for that edition", async () => {
    const fake = setupFakeSupabase({
      userEmail: ALLOWED_EMAIL,
      result: { data: row(fixturePayload()), error: null },
    });
    await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) });
    const firstVoteRead = fake.calls.findIndex((call) => call[0] === "from" && call[1] === "taste_votes");
    expect(fake.calls.slice(0, 5)).toEqual([
      ["from", "editions"],
      ["select", "id, date, slot, style, payload"],
      ["eq", "date", "2026-11-24"],
      ["eq", "slot", "evening"],
      ["maybeSingle"],
    ]);
    expect(fake.calls.slice(firstVoteRead, firstVoteRead + 4)).toEqual([
      ["from", "taste_votes"],
      ["select", "story_key, vote"],
      ["eq", "user_id", FIXTURE_USER_ID],
      ["eq", "edition_id", "ed-1"],
    ]);
  });

  it("renders the same markup whatever the stored style, and never prints the style", async () => {
    const asB = await renderEdition(fixturePayload(), "B");
    const asA = await renderEdition(fixturePayload(), "A");
    expect(asA).toBe(asB);
    expect(asB).not.toMatch(/style\s*[AB]\b/i);
    expect(asB).toContain('class="ed"');
  });

  it("renders the masthead with Chicago date, slot and next time in CT", async () => {
    const html = await renderEdition(fixturePayload());
    expect(html).toContain("Tuesday, November 24, 2026");
    expect(html).toContain("Tue, Nov 24");
    expect(html).toContain(">Evening<");
    expect(html).toContain("Next 6:30 AM CT");
    expect(html).toContain(">caughtUp<");
  });

  it("shows every story's kicker, headline, summary, why and newSince", async () => {
    const payload = fixturePayload();
    const html = await renderEdition(payload);
    for (const section of payload.sections) {
      for (const story of section.stories) {
        expect(html).toContain(esc(String(story.headline)));
        expect(html).toContain(esc(String(story.summary)));
        expect(html).toContain(esc(String(story.why)));
        if (typeof story.newSince === "string") expect(html).toContain(esc(story.newSince));
        if (typeof story.kicker === "string") {
          const kicker = section.key === "front" ? `Front page · ${story.kicker}` : story.kicker;
          expect(html).toContain(esc(kicker));
        }
      }
    }
    expect(html.match(/For you/g)).toHaveLength(13);
    expect(html.match(/New since last edition/g)).toHaveLength(2);
  });

  it("links every source with the exact payload href, target=_blank and rel=noopener noreferrer", async () => {
    const payload = fixturePayload();
    const html = await renderEdition(payload);
    let total = 0;
    for (const section of payload.sections) {
      for (const story of section.stories) {
        for (const source of story.sources as Json[]) {
          total += 1;
          const label = `${String(source.handle)} · ${String(source.title)}`;
          expect(html).toContain(
            `<a href="${esc(String(source.href))}" target="_blank" rel="noopener noreferrer"`,
          );
          expect(html).toContain(`>${esc(label)}</a>`);
        }
      }
    }
    expect(total).toBe(18);
    const external = html.match(/<a [^>]*href="https:\/\/(x|twitter)\.com\/[^"]*"[^>]*>/g) ?? [];
    // 18 sources + the photo caption link.
    expect(external).toHaveLength(19);
    for (const tag of external) {
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
    const articles = extractArticles(html);
    expect(articles.length).toBeGreaterThan(0);
    for (const article of articles) {
      expect(article).not.toMatch(/<a\b[^>]*\bhref="(?!https:\/\/(x|twitter)\.com\/|#)/);
    }
    const outside = articles.reduce((rest, article) => rest.replace(article, ""), html);
    const outsideHrefs = [...outside.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((match) => match[1]);
    expect(outsideHrefs).toContain("/");
    expect(outsideHrefs).toContain("/archive");
    expect(outsideHrefs).toContain("/settings");
    expect(outsideHrefs).toContain("/onboarding");
    for (const href of outsideHrefs) {
      expect(href).toMatch(
        /^(?:https:\/\/(?:x|twitter)\.com\/[^"]*|#[^"]*|\/|\/archive|\/settings|\/onboarding|\/e\/\d{4}-\d{2}-\d{2}\/(?:morning|evening))$/,
      );
    }
  });

  it("AT-4: renders the lead photo with url, referrerpolicy, loading=eager, alt=caption, and caption source link", async () => {
    const html = await renderEdition(fixturePayload());
    const imgs = extractImgTags(html);
    const leadImgs = imgs.filter((tag) => tag.includes('class="ed-photo-img"'));
    expect(leadImgs).toHaveLength(1);

    const leadImg = leadImgs[0]!;
    expect(leadImg).toContain(
      `src="${esc("https://pbs.twimg.com/media/Fixture_Lead-01.jpg?format=jpg&name=large")}"`,
    );
    expect(leadImg).toMatch(/\breferrerpolicy="no-referrer"/i);
    expect(leadImg).toContain('loading="eager"');
    expect(leadImg).toContain(
      `alt="${esc("The opening bell, with the ticker on the big board for the first time.")}"`,
    );

    expect(html.match(/<figure\b[^>]*class="ed-photo"/g)).toHaveLength(1);
    expect(html.match(/<figcaption\b/g)).toHaveLength(1);
    expect(html).toContain(
      `<figcaption class="ed-photo-caption"><a href="https://x.com/markets_desk/status/1861000000000000001" target="_blank" rel="noopener noreferrer">${esc(
        "The opening bell, with the ticker on the big board for the first time.",
      )}</a></figcaption>`,
    );
  });

  it("AT-5: renders side and grid thumbnails with loading=lazy, referrerpolicy, caption alt, no figcaption, and no slots on photo-less stories", async () => {
    const html = await renderEdition(fixturePayload());
    const imgs = extractImgTags(html);
    expect(imgs).toHaveLength(3);
    expect(imgs.filter((tag) => tag.includes('class="ed-photo-img"'))).toHaveLength(1);
    expect(imgs.filter((tag) => tag.includes('class="ed-thumb-img"'))).toHaveLength(2);
    expect(html.match(/<figcaption\b/g)).toHaveLength(1);

    const articles = extractArticles(html);
    expect(articles).toHaveLength(13);

    const sideWithPhoto = articles.find((a) =>
      a.includes(esc("Dow falls 1,100 and closes below 50,000")),
    );
    expect(sideWithPhoto).toBeDefined();
    expect(sideWithPhoto).toContain('class="ed-thumb"');
    expect(sideWithPhoto).not.toContain("<figcaption");
    expect(sideWithPhoto).not.toContain("ed-photo");
    expect(sideWithPhoto!.indexOf("ed-thumb")).toBeLessThan(
      sideWithPhoto!.indexOf('class="ed-kicker"'),
    );
    const sideImgs = extractImgTags(sideWithPhoto!);
    expect(sideImgs).toHaveLength(1);
    expect(sideImgs[0]).toContain('class="ed-thumb-img"');
    expect(sideImgs[0]).toContain(
      `src="${esc("https://pbs.twimg.com/media/Fixture_Side-01.jpg?format=jpg&name=large")}"`,
    );
    expect(sideImgs[0]).toContain('loading="lazy"');
    expect(sideImgs[0]).toMatch(/\breferrerpolicy="no-referrer"/i);
    expect(sideImgs[0]).toContain(
      `alt="${esc("Traders on the exchange floor watching the close below 50,000.")}"`,
    );

    const gridWithPhoto = articles.find((a) =>
      a.includes(esc("Apple is building its own AI agent")),
    );
    expect(gridWithPhoto).toBeDefined();
    expect(gridWithPhoto).toContain('class="ed-thumb"');
    expect(gridWithPhoto).not.toContain("<figcaption");
    expect(gridWithPhoto).not.toContain("ed-photo");
    expect(gridWithPhoto!.indexOf("ed-thumb")).toBeLessThan(
      gridWithPhoto!.indexOf('class="ed-kicker"'),
    );
    const gridImgs = extractImgTags(gridWithPhoto!);
    expect(gridImgs).toHaveLength(1);
    expect(gridImgs[0]).toContain('class="ed-thumb-img"');
    expect(gridImgs[0]).toContain(
      `src="${esc("https://pbs.twimg.com/media/Fixture_Grid-01.jpg?format=jpg&name=large")}"`,
    );
    expect(gridImgs[0]).toContain('loading="lazy"');
    expect(gridImgs[0]).toMatch(/\breferrerpolicy="no-referrer"/i);
    expect(gridImgs[0]).toContain(
      `alt="${esc("An employee testing the new on-device assistant prototype.")}"`,
    );

    const leadArticle = articles.find((a) =>
      a.includes(esc("Anthropic's first day: up 34%, closed up 17%")),
    );
    expect(leadArticle).toBeDefined();
    expect(leadArticle).not.toContain("<img");
    expect(leadArticle).not.toContain("ed-thumb");

    const withoutPhotoArticles = articles.filter(
      (a) => a !== sideWithPhoto && a !== gridWithPhoto,
    );
    expect(withoutPhotoArticles).toHaveLength(11);
    for (const article of withoutPhotoArticles) {
      expect(article).not.toContain("<img");
      expect(article).not.toContain("ed-photo");
      expect(article).not.toContain("ed-thumb");
      expect(article).not.toContain("<figure");
    }

    const insideMatch = /<nav\b[^>]*class="ed-inside"[\s\S]*?<\/nav>/.exec(html);
    if (insideMatch) {
      expect(insideMatch[0]).not.toContain("<img");
      expect(insideMatch[0]).not.toContain("ed-photo");
      expect(insideMatch[0]).not.toContain("ed-thumb");
    }
  });

  it("AT-6: renders no img and no photo/thumb slots when no story has a photo (without failing on unrelated 'photo' copy)", async () => {
    const payload = fixturePayload();
    stripAllPhotos(payload);
    payload.sections[1]!.stories[0]!.summary = "A curated photo archive launched for researchers.";
    const html = await renderEdition(payload);
    expect(html).toContain("A curated photo archive launched for researchers.");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<figure");
    expect(html).not.toContain("<figcaption");
    expect(html).not.toMatch(/\bed-photo(?:-img|-caption)?\b/);
    expect(html).not.toMatch(/\bed-thumb(?:-img)?\b/);
  });

  it("AT-7: renders img with alt equal to story headline and omits figcaption when caption is missing", async () => {
    const payload = fixturePayload();
    const leadStory = payload.sections[0]!.stories[0]!;
    const sideStory = payload.sections[0]!.stories[1]!;
    const gridStory = payload.sections[1]!.stories[0]!;

    delete (leadStory.photo as Json).caption;
    (sideStory.photo as Json).caption = "   ";
    (gridStory.photo as Json).caption = 123;

    const html = await renderEdition(payload);
    const imgs = extractImgTags(html);
    expect(imgs).toHaveLength(3);
    expect(html).not.toContain("<figcaption");
    expect(html).not.toContain('alt=""');

    const leadImg = imgs.find((tag) => tag.includes('class="ed-photo-img"'));
    expect(leadImg).toBeDefined();
    expect(leadImg).toContain(`alt="${esc(String(leadStory.headline))}"`);

    const sideImg = imgs.find((tag) => tag.includes("Fixture_Side-01.jpg"));
    expect(sideImg).toBeDefined();
    expect(sideImg).toContain(`alt="${esc(String(sideStory.headline))}"`);

    const gridImg = imgs.find((tag) => tag.includes("Fixture_Grid-01.jpg"));
    expect(gridImg).toBeDefined();
    expect(gridImg).toContain(`alt="${esc(String(gridStory.headline))}"`);
  });

  it("AT-2: never renders hostile photo.url strings in an <img src>", async () => {
    const url501 = `https://pbs.twimg.com/${"a".repeat(479)}`;
    const hostileUrls: readonly string[] = [
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "http://pbs.twimg.com/media/a.jpg",
      "https://pbs.twimg.com.evil.com/a.jpg",
      "https://pbs.twimg.com@evil.com/a.jpg",
      "https://pbs.twimg.com:444/a.jpg",
      "https://pbs.twimg.com:443/a.jpg",
      "https://pbs.twimg.com/../a.jpg",
      "https://pbs.twimg.com/media/../a.jpg",
      "https://pbs.twimg.com/media/..",
      "https://pbs.twimg.com/%2e%2e/a.jpg",
      "https://pbs.twimg.com/a\\b.jpg",
      "https://pbs.twimg.com/a.jpg\n",
      "//pbs.twimg.com/a.jpg",
      "https://sub.pbs.twimg.com/a.jpg",
      "https://user:pass@pbs.twimg.com/a.jpg",
      "https://pbs.twimg.com/",
      url501,
      "https://pbs.twimg.com/media/a%5Cb.jpg",
      "https://pbs.twimg.com/media/a%5cb.jpg",
      "https://pbs.twimg.com/a%3fb/%2e%2e/c.jpg",
      "https://pbs.twimg.com/media/%2e%2e/a.jpg",
      "https://pbs.twimg.com/media/%2E./a.jpg",
      "https://pbs.twimg.com/media/.%2e/a.jpg",
      "https://pbs.twimg.com/media/%2E%2E/a.jpg",
      "https://pbs.twimg.com/./a.jpg",
      "https://pbs.twimg.com/media/%2e/a.jpg",
      "https://pbs.twimg.com/media/.",
      "https://pbs.twimg.com/a%2F..%2Fb.jpg",
      "https://pbs.twimg.com/a%2f.%2fb.jpg",
      "https://pbs.twimg.com/media/%E0%A4%A.jpg",
    ];

    for (const badUrl of hostileUrls) {
      const payload = fixturePayload();
      stripAllPhotos(payload);
      const badPhoto = {
        url: badUrl,
        caption: "Hostile",
        sourceUrl: "https://x.com/markets_desk/status/1861000000000000001",
      };
      payload.sections[0]!.stories[0]!.photo = { ...badPhoto };
      payload.sections[0]!.stories[1]!.photo = { ...badPhoto };
      payload.sections[1]!.stories[0]!.photo = { ...badPhoto };

      const html = await renderEdition(payload);
      expect(html, badUrl).not.toContain("<img");
      expect(html, badUrl).not.toContain(`src="${esc(badUrl)}"`);
    }
  });

  it("AT-9: SSR HTML contains no onerror=/onclick= or other inline event handlers, no script tags, and no dangerouslySetInnerHTML", async () => {
    const html = await renderEdition(fixturePayload());
    expect(html).not.toMatch(/\sonerror\s*=/i);
    expect(html).not.toMatch(/\sonclick\s*=/i);
    expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });

  it("lists non-empty sections in Inside this edition and as anchored blocks, hiding empty ones", async () => {
    const html = await renderEdition(fixturePayload());
    expect(html).toContain("Inside this edition");
    for (const [key, title, first, count] of [
      ["ai", "AI &amp; Tech", "Apple is building its own AI agent", "3 stories"],
      ["baseball", "Baseball", "Vesia wants three years; Cubs eye Duran and Sato", "4 stories"],
      ["markets", "Markets", "Ten-year yield drops to its lowest since August", "2 stories"],
      ["people", "Your people", esc("A friend's note-taking app hits number one on Product Hunt"), "1 story"],
    ] as const) {
      expect(html).toContain(`href="#${key}"`);
      expect(html).toContain(`id="${key}"`);
      expect(html).toContain(`>${title}<`);
      expect(html).toContain(first);
      expect(html).toContain(`>${count}<`);
    }
    expect(html).not.toContain("faith");
    expect(html).not.toContain("Faith");
    expect(html).not.toMatch(/Top \d+ of/);
  });

  it("renders the caught-up footer with the next edition time", async () => {
    const html = await renderEdition(fixturePayload());
    expect(html).toContain(esc("You're caught up."));
    expect(html).toContain(
      esc("That's everything worth your time. The next edition lands at 6:30 AM CT."),
    );
  });

  it("escapes payload text instead of rendering HTML", async () => {
    const payload = fixturePayload();
    payload.sections[1]!.stories[0]!.headline = "<script>alert(1)</script>";
    payload.sections[1]!.stories[0]!.why = '<img src=x onerror="alert(2)">';
    const html = await renderEdition(payload);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
  });

  it.each([
    ["null", null],
    ["a string", "nope"],
    ["empty object", {}],
    ["sections not an array", { sections: 5 }],
    [
      "garbage stories",
      {
        nextEditionAt: 12,
        sections: [{ key: "front", stories: [null, { headline: 3 }, { headline: "Only one" }] }, 7],
      },
    ],
  ])("renders without throwing for a bad payload: %s", async (_label, payload) => {
    const html = await renderEdition(payload);
    expect(html).toContain(">caughtUp<");
    expect(html).toContain(esc("You're caught up."));
    // The row's date and slot still head the page.
    expect(html).toContain("Tuesday, November 24, 2026");
  });

  it("calls notFound for bad params without querying, and for a missing row or a query error", async () => {
    const fake = setupFakeSupabase({ userEmail: ALLOWED_EMAIL });
    await expect(
      EditionPage({ params: Promise.resolve({ date: "nope", slot: "evening" }) }),
    ).rejects.toBeInstanceOf(NotFoundSignal);
    expect(fake.fromMock).not.toHaveBeenCalled();

    setupFakeSupabase({ userEmail: ALLOWED_EMAIL, result: { data: null, error: null } });
    await expect(
      EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }),
    ).rejects.toBeInstanceOf(NotFoundSignal);

    setupFakeSupabase({
      userEmail: ALLOWED_EMAIL,
      result: { data: row(fixturePayload()), error: new Error("boom") },
    });
    await expect(
      EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }),
    ).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("P2: renders stored 'more' and 'less' votes pressed on first render", async () => {
    setupFakeSupabase({
      userEmail: ALLOWED_EMAIL,
      result: { data: row(fixturePayload()), error: null },
      votesResult: {
        data: [
          { story_key: "anthropic-first-day", vote: "more" },
          { story_key: "apple-ai-agent", vote: "less" },
        ],
        error: null,
      },
    });
    const element = await EditionPage({
      params: Promise.resolve({ date: "2026-11-24", slot: "evening" }),
    });
    const html = renderToStaticMarkup(element);

    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-pressed="true"[^>]*>More like this<\/button>/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Less like this<\/button>/);
  });

  it("P5: votes query error or thrown rejection still renders the edition with no button pressed and no 404", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const scenario of [
        {
          label: "error result",
          votes: { votesResult: { data: null, error: new Error("votes table unavailable") } },
        },
        {
          label: "thrown rejection",
          votes: { votesRejects: new Error("socket hang up while reading taste_votes") },
        },
      ]) {
        notFoundMock.mockClear();
        errorSpy.mockClear();
        setupFakeSupabase({
          userEmail: ALLOWED_EMAIL,
          result: { data: row(fixturePayload()), error: null },
          ...scenario.votes,
        });
        const element = await EditionPage({
          params: Promise.resolve({ date: "2026-11-24", slot: "evening" }),
        });
        const html = renderToStaticMarkup(element);

        expect(notFoundMock, scenario.label).not.toHaveBeenCalled();
        expect(html, scenario.label).toContain(">caughtUp<");
        expect(html, scenario.label).toContain('class="ed-taste"');
        expect(html, scenario.label).not.toContain('aria-pressed="true"');
        expect(errorSpy, scenario.label).not.toHaveBeenCalled();
      }
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("P6: redirects to /signin without querying when signed out or not Matt", async () => {
    for (const email of [null, "other@example.com"]) {
      const fake = setupFakeSupabase({ userEmail: email });
      await expect(
        EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) }),
      ).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
      expect(fake.fromMock).not.toHaveBeenCalled();
    }
  });
});

describe("edition page source guards", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL); vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN); });
  afterEach(() => { vi.unstubAllEnvs(); });
  it("P6: rejects identity and bad params before any database read", async () => {
    for (const email of [null, "other@example.com"]) {
      const fake = setupFakeSupabase({ userEmail: email });
      await expect(EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) })).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
      expect(fake.fromMock).not.toHaveBeenCalled();
    }
    const fake = setupFakeSupabase({ userEmail: ALLOWED_EMAIL });
    await expect(EditionPage({ params: Promise.resolve({ date: "../bad", slot: "evening" }) })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(fake.fromMock).not.toHaveBeenCalled();
  });

  it("uses no dangerouslySetInnerHTML anywhere in the edition lane", () => {
    const componentsDir = path.join(REPO_ROOT, "src", "components", "edition");
    const files = [
      PAGE_SOURCE_PATH,
      path.join(REPO_ROOT, "src", "lib", "edition-view.ts"),
      ...readdirSync(componentsDir).map((name) => path.join(componentsDir, name)),
    ];
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain("dangerouslySetInnerHTML");
    }
  });
});
