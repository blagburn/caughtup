import { describe, expect, it } from "vitest";
import { toEditionView, type EditionView } from "@/lib/edition-view";
import { validateEditionPayload } from "@/lib/publish/validate";
import fixture from "./fixtures/edition-b.json";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type Payload = Record<string, unknown> & { sections: Array<Record<string, unknown>> };

function fixturePayload(): Payload {
  return clone(fixture) as unknown as Payload;
}

function allStories(view: EditionView) {
  return [...(view.front?.stories ?? []), ...view.sections.flatMap((s) => s.stories)];
}

describe("edition fixture", () => {
  it("is a valid edition per the publish schema", () => {
    const result = validateEditionPayload(fixturePayload());
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });
});

describe("toEditionView: fixture", () => {
  const view = toEditionView(fixturePayload());

  it("formats the edition date, slot and next-edition time in America/Chicago with CT", () => {
    expect(view.dateLong).toBe("Tuesday, November 24, 2026");
    expect(view.dateShort).toBe("Tue, Nov 24");
    expect(view.slotLabel).toBe("Evening");
    // 2026-11-25T12:30:00Z is 6:30 AM CST.
    expect(view.nextEditionTime).toBe("6:30 AM CT");
  });

  it("uses CDT in summer and plain spaces in the time", () => {
    const summer = toEditionView({ ...fixturePayload(), nextEditionAt: "2026-07-01T23:30:00Z" });
    expect(summer.nextEditionTime).toBe("6:30 PM CT");
    expect(summer.nextEditionTime).not.toMatch(/[  ]/);
  });

  it("splits the front section from the other sections and drops empty ones", () => {
    expect(view.front?.key).toBe("front");
    expect(view.front?.stories.map((s) => s.headline)).toEqual([
      "Anthropic's first day: up 34%, closed up 17%",
      "Dow falls 1,100 and closes below 50,000",
      "Grok Bot can now call a business for you",
    ]);
    expect(view.sections.map((s) => s.key)).toEqual(["ai", "baseball", "markets", "people"]);
    expect(view.sections.map((s) => s.anchor)).toEqual(["ai", "baseball", "markets", "people"]);
    expect(view.sections.find((s) => s.key === "faith")).toBeUndefined();
  });

  it("keeps every story in every section", () => {
    const counts = Object.fromEntries(view.sections.map((s) => [s.key, s.stories.length]));
    expect(counts).toEqual({ ai: 3, baseball: 4, markets: 2, people: 1 });
    expect(allStories(view)).toHaveLength(13);
  });

  it("prefixes front kickers with 'Front page' and leaves other kickers as is", () => {
    expect(view.front?.stories.map((s) => s.kicker)).toEqual([
      "Front page · Markets & AI",
      "Front page · Markets",
      "Front page · AI & Tech",
    ]);
    const ai = view.sections[0]!;
    expect(ai.stories.map((s) => s.kicker)).toEqual(["Platforms", null, "Talks"]);
  });

  it("carries summary, why, newSince and every source with the exact payload href", () => {
    const dow = view.front!.stories[1]!;
    expect(dow.summary).toContain("The Dow closed below 50,000");
    expect(dow.why).toBe("Biggest market move of the week.");
    expect(dow.newSince).toBe("This morning it was down 400; selling picked up after 2 PM.");
    expect(dow.sources).toEqual([
      {
        href: "https://x.com/markets_desk/status/1861000000000000004",
        label: "@markets_desk · Dow closes at 49,812",
      },
      {
        href: "https://x.com/chart_room/status/1861000000000000005",
        label: "@chart_room · Six straight losses for the S&P 500",
      },
    ]);
    expect(allStories(view).filter((s) => s.newSince)).toHaveLength(2);
    expect(view.front!.stories[0]!.sources).toHaveLength(3);
    expect(view.front!.stories[0]!.sources[2]!.href).toBe(
      "https://twitter.com/ai_notes/status/1861000000000000003",
    );
  });

  it("exposes valid photos on the lead and on non-lead stories (AT-1)", () => {
    expect(view.front!.stories[0]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/Fixture_Lead-01.jpg?format=jpg&name=large",
      caption: "The opening bell, with the ticker on the big board for the first time.",
      sourceUrl: "https://x.com/markets_desk/status/1861000000000000001",
    });
    expect(view.front!.stories[1]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/Fixture_Side-01.jpg?format=jpg&name=large",
      caption: "Traders on the exchange floor watching the close below 50,000.",
      sourceUrl: "https://x.com/markets_desk/status/1861000000000000004",
    });
    expect(view.front!.stories[2]!.photo).toBeNull();
    expect(view.sections[0]!.stories[0]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/Fixture_Grid-01.jpg?format=jpg&name=large",
      caption: "An employee testing the new on-device assistant prototype.",
      sourceUrl: "https://x.com/device_beat/status/1861000000000000007",
    });
    expect(view.sections[0]!.stories[1]!.photo).toBeNull();
    expect(allStories(view).filter((s) => s.photo)).toHaveLength(3);
  });

  it("never exposes the stored style", () => {
    const styled = toEditionView({ ...fixturePayload(), style: "A" });
    expect(JSON.stringify(styled)).not.toMatch(/"style"/);
    expect(styled).toEqual(toEditionView({ ...fixturePayload(), style: "B" }));
  });
});

describe("toEditionView: tolerant of bad payloads", () => {
  const badPayloads: unknown[] = [
    null,
    undefined,
    42,
    "edition",
    true,
    [],
    {},
    { sections: null },
    { sections: "front" },
    { sections: {} },
    { sections: [null, 1, "x", [], { stories: "nope" }] },
    { date: 20261124, slot: 7, nextEditionAt: {}, sections: [{ key: 5, title: [], stories: [1] }] },
    {
      date: "2026-02-30",
      slot: "noon",
      nextEditionAt: "not a date",
      sections: [
        {
          key: "front",
          title: "Front",
          stories: [
            null,
            { headline: 12, summary: "no headline" },
            { headline: "   " },
            {
              headline: "Survivor",
              kicker: 9,
              summary: ["x"],
              why: {},
              newSince: 3,
              photo: "https://pbs.twimg.com/media/x.jpg",
              sources: "https://x.com/a/status/1",
            },
          ],
        },
      ],
    },
  ];

  it.each(badPayloads.map((p) => [JSON.stringify(p) ?? String(p), p]))(
    "does not throw for %s",
    (_label, payload) => {
      expect(() => toEditionView(payload)).not.toThrow();
    },
  );

  it("returns an empty view for non-objects and missing sections", () => {
    for (const payload of [null, undefined, 42, "x", [], {}, { sections: "front" }]) {
      const view = toEditionView(payload);
      expect(view.front).toBeNull();
      expect(view.sections).toEqual([]);
      expect(view.dateLong).toBeNull();
      expect(view.slotLabel).toBeNull();
      expect(view.nextEditionTime).toBeNull();
    }
  });

  it("skips stories without a headline and nulls non-string fields", () => {
    const view = toEditionView(badPayloads[badPayloads.length - 1]);
    expect(view.dateLong).toBeNull();
    expect(view.slotLabel).toBeNull();
    expect(view.nextEditionTime).toBeNull();
    expect(view.front?.stories).toEqual([
      {
        key: "front-3",
        hasPayloadKey: false,
        kicker: "Front page",
        headline: "Survivor",
        summary: null,
        why: null,
        newSince: null,
        photo: null,
        sources: [],
      },
    ]);
  });

  it("sets hasPayloadKey to true for valid payload story keys and false for fallback keys", () => {
    const fixtureView = toEditionView(fixturePayload());
    expect(allStories(fixtureView).every((s) => s.hasPayloadKey)).toBe(true);

    const mixedView = toEditionView({
      sections: [
        {
          key: "ai",
          title: "AI & Tech",
          stories: [
            { key: "valid-story-1", headline: "Real key" },
            { key: "s1--", headline: "Double hyphen valid key" },
            { headline: "Missing key" },
            { key: "   ", headline: "Blank key" },
            { key: 42, headline: "Numeric key" },
            { key: "Invalid_Key!", headline: "Bad format key" },
          ],
        },
      ],
    });
    expect(
      mixedView.sections[0]!.stories.map((s) => ({
        key: s.key,
        hasPayloadKey: s.hasPayloadKey,
      })),
    ).toEqual([
      { key: "valid-story-1", hasPayloadKey: true },
      { key: "s1--", hasPayloadKey: true },
      { key: "ai-2", hasPayloadKey: false },
      { key: "ai-3", hasPayloadKey: false },
      { key: "ai-4", hasPayloadKey: false },
      { key: "ai-5", hasPayloadKey: false },
    ]);
  });

  it("drops sources and photos whose URLs are not X status / pbs.twimg.com URLs", () => {
    const payload = fixturePayload();
    const lead = (payload.sections[0]!.stories as Array<Record<string, unknown>>)[0]!;
    lead.photo = {
      url: "https://evil.example/pic.jpg",
      caption: "x",
      sourceUrl: "https://x.com/a/status/1",
    };
    lead.sources = [
      { href: "javascript:alert(1)", handle: "@a", title: "js" },
      { href: "https://evil.example/a/status/1", handle: "@b", title: "elsewhere" },
      { href: "https://x.com/ok_handle/status/123", handle: "@ok_handle", title: "kept" },
      { href: "https://x.com/no_text/status/456" },
      null,
      "https://x.com/c/status/1",
    ];
    const view = toEditionView(payload);
    const story = view.front!.stories[0]!;
    expect(story.photo).toBeNull();
    expect(story.sources).toEqual([
      { href: "https://x.com/ok_handle/status/123", label: "@ok_handle · kept" },
      { href: "https://x.com/no_text/status/456", label: "View post on X" },
    ]);
  });

  it("drops hostile photo.url vectors on both lead and non-lead stories (AT-2)", () => {
    const url501 = `https://pbs.twimg.com/${"a".repeat(479)}`;
    expect(url501.length).toBe(501);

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
      "https://pbs.twimg.com/a\nb.jpg",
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
      "https://pbs.twimg.com/media/a.jpg#frag",
      "https://pbs.twimg.com/media/a b.jpg",
    ];

    for (const badUrl of hostileUrls) {
      const payload = fixturePayload();
      const frontStories = payload.sections[0]!.stories as Array<Record<string, unknown>>;
      const aiStories = payload.sections[1]!.stories as Array<Record<string, unknown>>;
      const badPhoto = {
        url: badUrl,
        caption: "Hostile vector",
        sourceUrl: "https://x.com/markets_desk/status/1861000000000000001",
      };
      frontStories[0]!.photo = { ...badPhoto };
      frontStories[1]!.photo = { ...badPhoto };
      aiStories[0]!.photo = { ...badPhoto };

      const view = toEditionView(payload);
      expect(view.front!.stories[0]!.photo, `lead: ${badUrl}`).toBeNull();
      expect(view.front!.stories[1]!.photo, `side: ${badUrl}`).toBeNull();
      expect(view.sections[0]!.stories[0]!.photo, `grid: ${badUrl}`).toBeNull();
    }

    const validDotted = "https://pbs.twimg.com/media/Gx1.a..b.jpg?format=jpg&name=small";
    const validPayload = fixturePayload();
    const frontStories = validPayload.sections[0]!.stories as Array<Record<string, unknown>>;
    const aiStories = validPayload.sections[1]!.stories as Array<Record<string, unknown>>;
    frontStories[0]!.photo = {
      url: validDotted,
      caption: "Lead dotted",
      sourceUrl: "https://x.com/markets_desk/status/1861000000000000001",
    };
    aiStories[0]!.photo = {
      url: validDotted,
      caption: "Grid dotted",
      sourceUrl: "https://x.com/device_beat/status/1861000000000000007",
    };
    const validView = toEditionView(validPayload);
    expect(validView.front!.stories[0]!.photo?.url).toBe(validDotted);
    expect(validView.sections[0]!.stories[0]!.photo?.url).toBe(validDotted);
  });

  it("keeps the photo but unlinks the caption when sourceUrl is bad and drops non-object photos (AT-3)", () => {
    const payload = fixturePayload();
    const frontStories = payload.sections[0]!.stories as Array<Record<string, unknown>>;
    const aiStories = payload.sections[1]!.stories as Array<Record<string, unknown>>;
    frontStories[0]!.photo = {
      url: "https://pbs.twimg.com/media/a.jpg",
      caption: 5,
      sourceUrl: "javascript:x",
    };
    frontStories[1]!.photo = {
      url: "https://pbs.twimg.com/media/b.jpg",
      caption: "Kept caption",
      sourceUrl: "https://evil.example/a/status/1",
    };
    aiStories[0]!.photo = {
      url: "https://pbs.twimg.com/media/c.jpg",
      caption: 5,
      sourceUrl: "javascript:x",
    };
    const view = toEditionView(payload);
    expect(view.front!.stories[0]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/a.jpg",
      caption: null,
      sourceUrl: null,
    });
    expect(view.front!.stories[1]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/b.jpg",
      caption: "Kept caption",
      sourceUrl: null,
    });
    expect(view.sections[0]!.stories[0]!.photo).toEqual({
      url: "https://pbs.twimg.com/media/c.jpg",
      caption: null,
      sourceUrl: null,
    });

    for (const nonObject of ["https://pbs.twimg.com/media/x.jpg", null, 42, true, []]) {
      const p = fixturePayload();
      const fs = p.sections[0]!.stories as Array<Record<string, unknown>>;
      const as = p.sections[1]!.stories as Array<Record<string, unknown>>;
      fs[0]!.photo = nonObject;
      as[0]!.photo = nonObject;
      const v = toEditionView(p);
      expect(v.front!.stories[0]!.photo, `lead: ${JSON.stringify(nonObject)}`).toBeNull();
      expect(v.sections[0]!.stories[0]!.photo, `grid: ${JSON.stringify(nonObject)}`).toBeNull();
    }
  });

  it("falls back to the row date and slot when the payload lacks them", () => {
    const view = toEditionView({ sections: [] }, { date: "2026-11-24", slot: "morning" });
    expect(view.dateLong).toBe("Tuesday, November 24, 2026");
    expect(view.dateShort).toBe("Tue, Nov 24");
    expect(view.slotLabel).toBe("Morning");
  });

  it("titles sections from known keys and de-duplicates anchors", () => {
    const view = toEditionView({
      sections: [
        { key: "ai", stories: [{ headline: "One" }] },
        { key: "ai", title: "AI again", stories: [{ headline: "Two" }] },
        { title: "No key", stories: [{ headline: "Three" }] },
        { key: "Weird Key!", title: "Odd", stories: [{ headline: "Four" }] },
        { stories: [{ headline: "No key or title" }] },
      ],
    });
    expect(view.sections.map((s) => [s.title, s.anchor])).toEqual([
      ["AI & Tech", "ai"],
      ["AI again", "ai-2"],
      ["No key", "no-key"],
      ["Odd", "weird-key"],
    ]);
  });
});
