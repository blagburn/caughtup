export const TEST_APP_ORIGIN = "https://your-app.example.com";

/** Clearly fake non-hex bearer token (>= 64 chars, never secret-shaped). */
export const TEST_PUBLISH_TOKEN = `test-token-${"a".repeat(60)}`;

export interface EditionFixtureOverrides {
  schemaVersion?: unknown;
  date?: unknown;
  slot?: unknown;
  publishedAt?: unknown;
  nextEditionAt?: unknown;
  style?: unknown;
  readsUsed?: unknown;
  sections?: unknown;
  [extraKey: string]: unknown;
}

export function buildValidStory(
  key = "lead-market-brief",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    key,
    kicker: "Markets",
    headline: `Briefing on ${key}`,
    summary: "Three concise sentences summarizing what changed overnight.",
    why: "Relevant to long-term capital allocation.",
    sources: [
      {
        href: "https://x.com/analyst_one/status/1800000000000000001",
        handle: "@analyst_one",
        title: "Morning thread on macro data",
        postedAt: "2026-11-20T11:00:00Z",
      },
    ],
    ...overrides,
  };
}

export function buildValidEdition(
  overrides: EditionFixtureOverrides = {},
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    schemaVersion: 1,
    date: "2026-11-20",
    slot: "morning",
    publishedAt: "2026-11-20T12:30:00Z",
    nextEditionAt: "2026-11-21T00:30:00Z",
    readsUsed: 14,
    sections: [
      {
        key: "front",
        title: "Front Page",
        stories: [
          buildValidStory("front-lead", {
            headline: "Fed holds steady as yields settle",
            photo: {
              url: "https://pbs.twimg.com/media/Example_Photo-01.jpg?format=jpg&name=medium",
              caption: "Yield curve snapshot",
              sourceUrl: "https://x.com/analyst_one/status/1800000000000000001",
            },
          }),
          buildValidStory("front-second", {
            headline: "Chip supply chains rebalance in Q4",
          }),
        ],
      },
      {
        key: "ai",
        title: "AI & Compute",
        stories: [
          buildValidStory("ai-eval-bench", {
            headline: "New reasoning benchmark tightens grading",
          }),
        ],
      },
      {
        key: "baseball",
        title: "Baseball",
        stories: [
          buildValidStory("winter-meetings-note", {
            headline: "Pitching market opens early at winter meetings",
          }),
        ],
      },
      {
        key: "markets",
        title: "Markets",
        stories: [],
      },
    ],
  };

  return { ...base, ...overrides };
}

/** Creates a ReadableStream that throws immediately if anything reads from it. */
export function createThrowingBodyStream(): {
  stream: ReadableStream<Uint8Array>;
  wasRead: () => boolean;
} {
  let readAttempted = false;
  // highWaterMark 0: with the default (1) a ReadableStream calls pull() once
  // right after construction to fill its queue, even if nothing ever reads it,
  // which would make wasRead() true for every request.
  const stream = new ReadableStream<Uint8Array>(
    {
      pull() {
        readAttempted = true;
        throw new Error("Body stream must not be read before auth/header checks");
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, wasRead: () => readAttempted };
}

/** Creates a multi-chunk ReadableStream and tracks how many chunks were pulled. */
export function createChunkedBodyStream(chunks: readonly Uint8Array[]): {
  stream: ReadableStream<Uint8Array>;
  chunksPulled: () => number;
  wasCancelled: () => boolean;
} {
  let index = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index]!);
      index += 1;
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    stream,
    chunksPulled: () => index,
    wasCancelled: () => cancelled,
  };
}
