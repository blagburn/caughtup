import { describe, expect, it } from "vitest";
import {
  MAX_VALIDATION_ISSUES,
  validateEditionPayload,
  type ValidationIssue,
} from "@/lib/publish/validate";
import { buildValidEdition, buildValidStory } from "./publish-fixtures";

function expectInvalidAtPath(
  payload: Record<string, unknown>,
  expectedPath: string,
): ValidationIssue[] {
  const result = validateEditionPayload(payload);
  expect(result.ok, `Expected failure at ${expectedPath}`).toBe(false);
  if (result.ok) return [];
  expect(
    result.issues.some(
      (issue: ValidationIssue) =>
        issue.path === expectedPath &&
        typeof issue.message === "string" &&
        issue.message.length > 0,
    ),
    `Expected path "${expectedPath}" in ${JSON.stringify(result.issues)}`,
  ).toBe(true);
  return result.issues;
}

describe("validateEditionPayload valid baseline", () => {
  it("accepts a well-formed edition (including twitter.com status URLs, newline in summary, and boundary lengths)", () => {
    const valid = buildValidEdition({
      sections: [
        {
          key: "front",
          title: "T".repeat(40),
          stories: [
            buildValidStory("a".repeat(64), {
              kicker: "K".repeat(40),
              headline: "H".repeat(140),
              summary: `${"S".repeat(200)}\n${"S".repeat(279)}`, // 480 chars with \n
              why: "W".repeat(140),
              newSince: "N".repeat(140),
              photo: {
                url: `https://pbs.twimg.com/${"p".repeat(478)}`, // exact 500 chars
                caption: "C".repeat(200),
                sourceUrl: "https://twitter.com/Valid_User_1/status/999",
              },
              sources: [
                {
                  href: "https://twitter.com/Valid_User_1/status/999",
                  handle: `@${"u".repeat(15)}`,
                  title: "T".repeat(200),
                  postedAt: "2026-11-20T11:00:00Z",
                },
              ],
            }),
          ],
        },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "faith", title: "Faith", stories: [] },
      ],
    });

    const result = validateEditionPayload(valid);
    expect(result.ok).toBe(true);
  });
});

describe("validateEditionPayload schema violations (spec A.5, AT-7 — one test per rule)", () => {
  it("rejects missing schemaVersion with path /schemaVersion (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.schemaVersion;
    expectInvalidAtPath(payload, "/schemaVersion");
  });

  it("rejects missing date with path /date (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.date;
    expectInvalidAtPath(payload, "/date");
  });

  it("rejects missing slot with path /slot (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.slot;
    expectInvalidAtPath(payload, "/slot");
  });

  it("rejects missing publishedAt with path /publishedAt (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.publishedAt;
    expectInvalidAtPath(payload, "/publishedAt");
  });

  it("rejects missing nextEditionAt with path /nextEditionAt (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.nextEditionAt;
    expectInvalidAtPath(payload, "/nextEditionAt");
  });

  it("rejects missing sections with path /sections (AT-7)", () => {
    const payload = buildValidEdition();
    delete payload.sections;
    expectInvalidAtPath(payload, "/sections");
  });

  it("rejects schemaVersion: 2 with path /schemaVersion (AT-7)", () => {
    expectInvalidAtPath(buildValidEdition({ schemaVersion: 2 }), "/schemaVersion");
  });

  it("rejects an extra top-level field with path '' (AT-7)", () => {
    expectInvalidAtPath(buildValidEdition({ unexpectedTopField: true }), "");
  });

  it("rejects an extra story field (html) with path /sections/0/stories/0 (AT-7)", () => {
    const payload = buildValidEdition();
    const sections = payload.sections as Record<string, unknown>[];
    const stories = sections[0]!.stories as Record<string, unknown>[];
    stories[0]!.html = "<b>injected</b>";
    expectInvalidAtPath(payload, "/sections/0/stories/0");
  });

  it("rejects slot: 'noon' with path /slot (AT-7)", () => {
    expectInvalidAtPath(buildValidEdition({ slot: "noon" }), "/slot");
  });

  it("rejects bad date pattern with path /date (AT-7)", () => {
    expectInvalidAtPath(buildValidEdition({ date: "2026/11/20" }), "/date");
    expectInvalidAtPath(buildValidEdition({ date: "11-20-2026" }), "/date");
  });

  it("rejects 3 sections (< minItems 4) with path /sections (AT-7)", () => {
    const payload = buildValidEdition();
    payload.sections = (payload.sections as unknown[]).slice(0, 3);
    expectInvalidAtPath(payload, "/sections");
  });

  it("rejects 7 sections (> maxItems 6) with path /sections (AT-7)", () => {
    const keys = ["front", "ai", "baseball", "faith", "markets", "people", "front"];
    const sections = keys.map((key, idx) => ({
      key,
      title: `Sec ${idx}`,
      stories: [],
    }));
    expectInvalidAtPath(buildValidEdition({ sections }), "/sections");
  });

  it("rejects 6 stories in a section (> maxItems 5) with path /sections/0/stories (AT-7)", () => {
    const payload = buildValidEdition();
    const sections = payload.sections as Record<string, unknown>[];
    sections[0]!.stories = Array.from({ length: 6 }, (_, i) =>
      buildValidStory(`story-num-${i}`),
    );
    expectInvalidAtPath(payload, "/sections/0/stories");
  });

  it("rejects 0 sources in a story (< minItems 1) with path /sections/0/stories/0/sources (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.sources = [];
    expectInvalidAtPath(payload, "/sections/0/stories/0/sources");
  });

  it("rejects 4 sources in a story (> maxItems 3) with path /sections/0/stories/0/sources (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.sources = [1, 2, 3, 4].map((n) => ({
      href: `https://x.com/u/status/${n}`,
      handle: "@u",
      title: `Source ${n}`,
      postedAt: "2026-11-20T11:00:00Z",
    }));
    expectInvalidAtPath(payload, "/sections/0/stories/0/sources");
  });

  it("rejects a 141-char headline with path /sections/0/stories/0/headline (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "h".repeat(141);
    expectInvalidAtPath(payload, "/sections/0/stories/0/headline");
  });

  it("rejects a 481-char summary with path /sections/0/stories/0/summary (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.summary = "s".repeat(481);
    expectInvalidAtPath(payload, "/sections/0/stories/0/summary");
  });

  it("rejects bad story key 'Bad_Key' with path /sections/0/stories/0/key (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.key = "Bad_Key";
    expectInvalidAtPath(payload, "/sections/0/stories/0/key");
  });

  it("rejects handle without '@' with path /sections/0/stories/0/sources/0/handle (AT-7)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    (stories[0]!.sources as Record<string, unknown>[])[0]!.handle = "analyst_one";
    expectInvalidAtPath(payload, "/sections/0/stories/0/sources/0/handle");
  });

  it("rejects readsUsed: 61 (and negative / float) with path /readsUsed (AT-7)", () => {
    expectInvalidAtPath(buildValidEdition({ readsUsed: 61 }), "/readsUsed");
    expectInvalidAtPath(buildValidEdition({ readsUsed: -1 }), "/readsUsed");
    expectInvalidAtPath(buildValidEdition({ readsUsed: 2.5 }), "/readsUsed");
  });

  it("rejects non-date-time publishedAt with path /publishedAt (AT-7)", () => {
    expectInvalidAtPath(
      buildValidEdition({ publishedAt: "not-a-timestamp" }),
      "/publishedAt",
    );
  });

  it("caps 21+ validation errors to at most 20 issues (AT-7)", () => {
    expect(MAX_VALIDATION_ISSUES).toBe(20);
    // 5 stories * 5 broken fields each = 25+ errors
    const brokenStories = Array.from({ length: 5 }, (_, i) => ({
      key: `BAD_KEY_${i}`,
      headline: "h".repeat(141),
      summary: "s".repeat(481),
      why: "w".repeat(141),
      sources: [
        {
          href: "https://evil.com/bad",
          handle: "no_at_sign_here",
          title: "t".repeat(201),
          postedAt: "invalid-date-time",
        },
      ],
    }));

    const payload = buildValidEdition({
      schemaVersion: 99,
      slot: "midnight",
      readsUsed: 999,
      sections: [
        { key: "front", title: "T".repeat(45), stories: brokenStories },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });

    const result = validateEditionPayload(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.length).toBe(20);
    }
  });

  it("never echoes submitted values or unknown property names in validation issues (AT-7)", () => {
    const canaries = [
      "CANARY_SLOT_VALUE_901",
      "CANARY_DATE_VALUE_902",
      "CANARY_PUBLISHED_VALUE_903",
      "CANARY_KEY_NAME_904",
      "CANARY_EXTRA_VALUE_905",
      "CANARY_STORY_KEY_906",
      "CANARY_HANDLE_907",
      "CANARY_HREF_908",
      "CANARY_PHOTO_909",
      "CANARY_CONTROL_910\u0007",
    ];

    const payload = buildValidEdition({
      slot: "CANARY_SLOT_VALUE_901",
      date: "CANARY_DATE_VALUE_902",
      publishedAt: "CANARY_PUBLISHED_VALUE_903",
      CANARY_KEY_NAME_904: "CANARY_EXTRA_VALUE_905",
    });
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.key = "CANARY_STORY_KEY_906";
    stories[0]!.headline = "CANARY_CONTROL_910\u0007";
    (stories[0]!.photo as Record<string, unknown>).url = "https://pbs.twimg.com/../CANARY_PHOTO_909";
    (stories[0]!.sources as Record<string, unknown>[])[0]!.handle = "CANARY_HANDLE_907";
    (stories[0]!.sources as Record<string, unknown>[])[0]!.href = "https://evil.com/CANARY_HREF_908";

    const result = validateEditionPayload(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const serialized = JSON.stringify(result.issues);
      for (const canary of canaries) {
        expect(serialized).not.toContain(canary.replace("\u0007", ""));
      }
    }
  });
});

describe("validateEditionPayload URL injection & host allowlists (spec A.6, AT-8)", () => {
  it("rejects every malicious or malformed photo.url vector in AT-8 with path /sections/0/stories/0/photo/url", () => {
    const url501 = `https://pbs.twimg.com/${"a".repeat(479)}`;
    expect(url501.length).toBe(501);

    const badPhotoUrls: readonly string[] = [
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
    ];

    for (const badUrl of badPhotoUrls) {
      const payload = buildValidEdition();
      const stories = (payload.sections as Record<string, unknown>[])[0]!
        .stories as Record<string, unknown>[];
      (stories[0]!.photo as Record<string, unknown>).url = badUrl;
      expectInvalidAtPath(payload, "/sections/0/stories/0/photo/url");
    }
  });

  it("rejects every malicious source.href and photo.sourceUrl vector in AT-8", () => {
    const badStatusUrls: readonly string[] = [
      "https://evil.com/x/status/1",
      "https://x.com/u/status/1?x=javascript:",
      "javascript://x.com/u/status/1",
      "https://x.com.evil.com/u/status/1",
      "https://twitter.com.evil.com/u/status/1",
      "https://sub.x.com/u/status/1",
      "http://x.com/u/status/1",
      "https://x.com@evil.com/u/status/1",
      "https://x.com:443/u/status/1",
      "https://x.com/u/status/1#frag",
      "https://x.com/u/status/1\n",
    ];

    for (const badHref of badStatusUrls) {
      const srcPayload = buildValidEdition();
      const srcStories = (srcPayload.sections as Record<string, unknown>[])[0]!
        .stories as Record<string, unknown>[];
      (srcStories[0]!.sources as Record<string, unknown>[])[0]!.href = badHref;
      expectInvalidAtPath(srcPayload, "/sections/0/stories/0/sources/0/href");

      const photoPayload = buildValidEdition();
      const photoStories = (photoPayload.sections as Record<string, unknown>[])[0]!
        .stories as Record<string, unknown>[];
      (photoStories[0]!.photo as Record<string, unknown>).sourceUrl = badHref;
      expectInvalidAtPath(photoPayload, "/sections/0/stories/0/photo/sourceUrl");
    }
  });
});

describe("validateEditionPayload text control & bidi injection (spec A.6, AT-9)", () => {
  it("rejects headlines containing U+0000, U+0007, U+007F, U+0085, U+2028, U+202E, U+2066 and sibling control/bidi chars (AT-9)", () => {
    const forbiddenChars: readonly string[] = [
      "\u0000", // NUL
      "\u0007", // BEL
      "\u0009", // TAB (C0 except \n)
      "\u000d", // CR
      "\u001f", // US
      "\u007f", // DEL
      "\u0080", // C1 start
      "\u0085", // NEL
      "\u009f", // C1 end
      "\u2028", // Line separator
      "\u2029", // Paragraph separator
      "\u202a", // LRE
      "\u202e", // RLO
      "\u2066", // LRI
      "\u2069", // PDI
    ];

    for (const ch of forbiddenChars) {
      const payload = buildValidEdition();
      const stories = (payload.sections as Record<string, unknown>[])[0]!
        .stories as Record<string, unknown>[];
      stories[0]!.headline = `Safe prefix ${ch} suffix`;
      expectInvalidAtPath(payload, "/sections/0/stories/0/headline");
    }
  });

  it("rejects forbidden control/bidi chars in section.title, summary, why, kicker, newSince, photo.caption, and source.title", () => {
    const targets: ReadonlyArray<{
      mutate: (p: Record<string, unknown>) => void;
      path: string;
    }> = [
      {
        path: "/sections/0/title",
        mutate: (p) => {
          ((p.sections as Record<string, unknown>[])[0]!).title = "Front\u202ePage";
        },
      },
      {
        path: "/sections/0/stories/0/kicker",
        mutate: (p) => {
          (((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!).kicker =
            "Kick\u0007er";
        },
      },
      {
        path: "/sections/0/stories/0/summary",
        mutate: (p) => {
          (((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!).summary =
            "Sum\u0085mary";
        },
      },
      {
        path: "/sections/0/stories/0/why",
        mutate: (p) => {
          (((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!).why =
            "Why\u2066here";
        },
      },
      {
        path: "/sections/0/stories/0/newSince",
        mutate: (p) => {
          (((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!).newSince =
            "New\u2028since";
        },
      },
      {
        path: "/sections/0/stories/0/photo/caption",
        mutate: (p) => {
          ((((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!).photo as Record<
            string,
            unknown
          >).caption = "Cap\u007ftion";
        },
      },
      {
        path: "/sections/0/stories/0/sources/0/title",
        mutate: (p) => {
          (((((p.sections as Record<string, unknown>[])[0]!.stories as Record<string, unknown>[])[0]!)
            .sources as Record<string, unknown>[])[0]!).title = "Src\u0000Title";
        },
      },
    ];

    for (const { mutate, path } of targets) {
      const payload = buildValidEdition();
      mutate(payload);
      expectInvalidAtPath(payload, path);
    }
  });

  it("accepts '<script>alert(1)</script>' as plain text in a headline (AT-9)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "<script>alert(1)</script>";

    const result = validateEditionPayload(payload);
    expect(result.ok).toBe(true);
  });
});

describe("validateEditionPayload extra domain rules (spec A.6, AT-10)", () => {
  it("rejects impossible calendar dates (2026-02-30, 2026-13-01, non-leap 2025-02-29) and accepts leap day 2028-02-29 (AT-10)", () => {
    for (const badDate of [
      "2026-02-30",
      "2026-13-01",
      "2026-00-10",
      "2026-11-00",
      "2026-04-31",
      "2025-02-29",
    ]) {
      expectInvalidAtPath(buildValidEdition({ date: badDate }), "/date");
    }

    const leapValid = buildValidEdition({
      date: "2028-02-29",
      publishedAt: "2028-02-29T12:30:00Z",
      nextEditionAt: "2028-03-01T00:30:00Z",
    });
    expect(validateEditionPayload(leapValid).ok).toBe(true);
  });

  it("rejects nextEditionAt equal to or earlier than publishedAt, including cross-offset equality (AT-10)", () => {
    expectInvalidAtPath(
      buildValidEdition({
        publishedAt: "2026-11-20T12:30:00Z",
        nextEditionAt: "2026-11-20T12:30:00Z",
      }),
      "/nextEditionAt",
    );

    // Same instant in -06:00 vs Z
    expectInvalidAtPath(
      buildValidEdition({
        publishedAt: "2026-11-20T12:30:00Z",
        nextEditionAt: "2026-11-20T06:30:00-06:00",
      }),
      "/nextEditionAt",
    );

    expectInvalidAtPath(
      buildValidEdition({
        publishedAt: "2026-11-20T12:30:00Z",
        nextEditionAt: "2026-11-20T12:29:59Z",
      }),
      "/nextEditionAt",
    );
  });

  it("rejects duplicate section keys with path /sections/i/key (AT-10)", () => {
    const payload = buildValidEdition({
      sections: [
        { key: "front", title: "Front", stories: [] },
        { key: "ai", title: "AI", stories: [] },
        { key: "front", title: "Duplicate Front", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    expectInvalidAtPath(payload, "/sections/2/key");
  });

  it("rejects duplicate story keys both within a section and across two sections (AT-10)", () => {
    const crossSection = buildValidEdition({
      sections: [
        {
          key: "front",
          title: "Front",
          stories: [buildValidStory("shared-story-key")],
        },
        {
          key: "ai",
          title: "AI",
          stories: [buildValidStory("shared-story-key")],
        },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    expectInvalidAtPath(crossSection, "/sections/1/stories/0/key");

    const sameSection = buildValidEdition({
      sections: [
        {
          key: "front",
          title: "Front",
          stories: [
            buildValidStory("dup-in-front"),
            buildValidStory("dup-in-front"),
          ],
        },
        { key: "ai", title: "AI", stories: [] },
        { key: "baseball", title: "Baseball", stories: [] },
        { key: "markets", title: "Markets", stories: [] },
      ],
    });
    expectInvalidAtPath(sameSection, "/sections/0/stories/1/key");
  });
});

function withPhotoUrl(url: string): Record<string, unknown> {
  const payload = buildValidEdition();
  const stories = (payload.sections as Record<string, unknown>[])[0]!
    .stories as Record<string, unknown>[];
  (stories[0]!.photo as Record<string, unknown>).url = url;
  return payload;
}

describe("validateEditionPayload photo URL decoded backslash (gate M32)", () => {
  it("rejects a percent-encoded backslash (%5C and %5c) in photo.url", () => {
    for (const url of [
      "https://pbs.twimg.com/media/a%5Cb.jpg",
      "https://pbs.twimg.com/media/a%5cb.jpg",
    ]) {
      expectInvalidAtPath(withPhotoUrl(url), "/sections/0/stories/0/photo/url");
    }
  });
});

describe("validateEditionPayload photo URL dot segments (gate S1)", () => {
  it("rejects dot segments hidden behind an encoded '?' before the raw path is split", () => {
    expectInvalidAtPath(
      withPhotoUrl("https://pbs.twimg.com/a%3fb/%2e%2e/c.jpg"),
      "/sections/0/stories/0/photo/url",
    );
  });

  it("rejects raw and percent-encoded '..' and '.' path segments", () => {
    for (const url of [
      "https://pbs.twimg.com/media/%2e%2e/a.jpg",
      "https://pbs.twimg.com/media/%2E./a.jpg",
      "https://pbs.twimg.com/media/.%2e/a.jpg",
      "https://pbs.twimg.com/media/%2E%2E/a.jpg",
      "https://pbs.twimg.com/./a.jpg",
      "https://pbs.twimg.com/media/%2e/a.jpg",
      "https://pbs.twimg.com/media/.",
      "https://pbs.twimg.com/a%2F..%2Fb.jpg", // encoded slashes around ..
      "https://pbs.twimg.com/a%2f.%2fb.jpg",
    ]) {
      expectInvalidAtPath(withPhotoUrl(url), "/sections/0/stories/0/photo/url");
    }
  });

  it("rejects a path segment that fails to percent-decode", () => {
    expectInvalidAtPath(
      withPhotoUrl("https://pbs.twimg.com/media/%E0%A4%A.jpg"),
      "/sections/0/stories/0/photo/url",
    );
  });

  it("still accepts ordinary dotted file names and a query string", () => {
    const result = validateEditionPayload(
      withPhotoUrl("https://pbs.twimg.com/media/Gx1.a..b.jpg?format=jpg&name=small"),
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });
});

function withPostedAt(postedAt: string): Record<string, unknown> {
  const payload = buildValidEdition();
  const stories = (payload.sections as Record<string, unknown>[])[0]!
    .stories as Record<string, unknown>[];
  (stories[0]!.sources as Record<string, unknown>[])[0]!.postedAt = postedAt;
  return payload;
}

describe("validateEditionPayload RFC 3339 timestamps (gate S2)", () => {
  const BAD_TIMESTAMPS: readonly string[] = [
    "2026-12-31T23:59:60Z", // leap second
    "0000-01-01T00:00:00Z", // year 0000
    "2026-11-20 " + "12:30:00Z", // Unicode whitespace separator
    "2026-11-20 12:30:00Z", // ASCII space separator
    "2026-11-20t12:30:00Z", // lowercase t
    "2026-11-20T12:30:00z", // lowercase z
    "2026-11-20T12:30:00.1234567890Z", // 10 fraction digits
    "2026-11-20T12:30Z", // no seconds
    "٢٠٢٦-11-20T12:30:00Z", // non-ASCII digits
  ];

  it("rejects non-ASCII-RFC-3339 publishedAt with path /publishedAt", () => {
    for (const value of BAD_TIMESTAMPS) {
      expectInvalidAtPath(buildValidEdition({ publishedAt: value }), "/publishedAt");
    }
  });

  it("rejects non-ASCII-RFC-3339 nextEditionAt with path /nextEditionAt", () => {
    for (const value of BAD_TIMESTAMPS) {
      expectInvalidAtPath(buildValidEdition({ nextEditionAt: value }), "/nextEditionAt");
    }
  });

  it("rejects non-ASCII-RFC-3339 sources[].postedAt with its path", () => {
    for (const value of BAD_TIMESTAMPS) {
      expectInvalidAtPath(withPostedAt(value), "/sections/0/stories/0/sources/0/postedAt");
    }
  });

  it("fails the ordering check closed when either timestamp does not parse", () => {
    expectInvalidAtPath(
      buildValidEdition({ publishedAt: "2026-12-31T23:59:60Z" }),
      "/nextEditionAt",
    );
    expectInvalidAtPath(
      buildValidEdition({
        publishedAt: "2026-12-31T23:00:00Z",
        nextEditionAt: "2026-12-31T23:59:60Z",
      }),
      "/nextEditionAt",
    );
  });

  it("accepts fractional seconds (1 and 9 digits) and numeric offsets", () => {
    const result = validateEditionPayload(
      buildValidEdition({
        publishedAt: "2026-11-20T12:30:00.1Z",
        nextEditionAt: "2026-11-20T18:30:00.123456789-06:00",
      }),
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(validateEditionPayload(withPostedAt("2026-11-20T05:00:00+05:30")).ok).toBe(true);
  });
});

describe("validateEditionPayload well-formed Unicode (gate N2)", () => {
  it("rejects a lone UTF-16 surrogate in a text field with that field's path", () => {
    for (const lone of ["\uD800", "\uDC00", "a\uD83Db"]) {
      const payload = buildValidEdition();
      const stories = (payload.sections as Record<string, unknown>[])[0]!
        .stories as Record<string, unknown>[];
      stories[0]!.headline = lone;
      expectInvalidAtPath(payload, "/sections/0/stories/0/headline");
    }

    const titled = buildValidEdition();
    (titled.sections as Record<string, unknown>[])[0]!.title = "Front\uD800";
    expectInvalidAtPath(titled, "/sections/0/title");
  });

  it("accepts a well-formed surrogate pair (emoji)", () => {
    const payload = buildValidEdition();
    const stories = (payload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    stories[0]!.headline = "Launch day 🚀";
    expect(validateEditionPayload(payload).ok).toBe(true);
  });
});

describe("validateEditionPayload photo.sourceUrl membership (specs/pictures.md AT-8)", () => {
  it("rejects a well-formed photo.sourceUrl that is not one of the story's sources at /sections/0/stories/0/photo/sourceUrl", () => {
    const differentStatusPayload = buildValidEdition();
    const frontStories = (differentStatusPayload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    (frontStories[0]!.photo as Record<string, unknown>).sourceUrl =
      "https://x.com/analyst_one/status/1800000000000009999";
    const statusIssues = expectInvalidAtPath(
      differentStatusPayload,
      "/sections/0/stories/0/photo/sourceUrl",
    );
    expect(JSON.stringify(statusIssues)).not.toContain("1800000000000009999");

    const differentHandlePayload = buildValidEdition();
    const handleStories = (differentHandlePayload.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    (handleStories[0]!.photo as Record<string, unknown>).sourceUrl =
      "https://x.com/other_handle/status/1800000000000000001";
    const handleIssues = expectInvalidAtPath(
      differentHandlePayload,
      "/sections/0/stories/0/photo/sourceUrl",
    );
    expect(JSON.stringify(handleIssues)).not.toContain("other_handle");

    const crossStoryPayload = buildValidEdition();
    const sections = crossStoryPayload.sections as Record<string, unknown>[];
    const leadStories = sections[0]!.stories as Record<string, unknown>[];
    const aiStories = sections[1]!.stories as Record<string, unknown>[];
    (aiStories[0]!.sources as Record<string, unknown>[])[0]!.href =
      "https://x.com/ai_only/status/1800000000000000099";
    (leadStories[0]!.photo as Record<string, unknown>).sourceUrl =
      "https://x.com/ai_only/status/1800000000000000099";
    expectInvalidAtPath(crossStoryPayload, "/sections/0/stories/0/photo/sourceUrl");

    const nonFrontPayload = buildValidEdition();
    const nonFrontAi = (nonFrontPayload.sections as Record<string, unknown>[])[1]!
      .stories as Record<string, unknown>[];
    nonFrontAi[0]!.photo = {
      url: "https://pbs.twimg.com/media/NonFront_01.jpg",
      caption: "AI chart",
      sourceUrl: "https://x.com/unlisted_author/status/1800000000000000888",
    };
    expectInvalidAtPath(nonFrontPayload, "/sections/1/stories/0/photo/sourceUrl");
  });

  it("accepts twitter.com href with x.com sourceUrl (and vice versa) for the same handle and status id, case-insensitively", () => {
    const twitterToX = buildValidEdition();
    const tStories = (twitterToX.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    tStories[0]!.sources = [
      {
        href: "https://x.com/other_post/status/1800000000000000002",
        handle: "@other_post",
        title: "First source",
        postedAt: "2026-11-20T10:00:00Z",
      },
      {
        href: "https://twitter.com/Analyst_One/status/1800000000000000001",
        handle: "@Analyst_One",
        title: "Photo source",
        postedAt: "2026-11-20T11:00:00Z",
      },
    ];
    (tStories[0]!.photo as Record<string, unknown>).sourceUrl =
      "https://x.com/analyst_one/status/1800000000000000001";
    const twitterToXResult = validateEditionPayload(twitterToX);
    expect(twitterToXResult.ok, JSON.stringify(twitterToXResult)).toBe(true);

    const xToTwitter = buildValidEdition();
    const xStories = (xToTwitter.sections as Record<string, unknown>[])[0]!
      .stories as Record<string, unknown>[];
    (xStories[0]!.sources as Record<string, unknown>[])[0]!.href =
      "https://x.com/analyst_one/status/1800000000000000001";
    (xStories[0]!.photo as Record<string, unknown>).sourceUrl =
      "https://twitter.com/ANALYST_ONE/status/1800000000000000001";
    const xToTwitterResult = validateEditionPayload(xToTwitter);
    expect(xToTwitterResult.ok, JSON.stringify(xToTwitterResult)).toBe(true);
  });
});
