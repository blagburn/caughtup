import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => { throw new Error(`NEXT_REDIRECT:${url}`); },
  notFound: (): never => { throw new Error("NEXT_NOT_FOUND"); },
}));
import type { Slot } from "@/lib/editions";
import { adjacentFilter, HUB_EDITIONS_LIMIT } from "@/lib/hub/editions";
import { buildValidEdition, TEST_APP_ORIGIN } from "./publish-fixtures";

const SLOT_RANK: Record<string, number> = { morning: 0, midday: 1, evening: 2 };

function row(date: string, slot: string) { return { id: `${date}-${slot}`, date, slot, style: "B", payload: buildValidEdition({ date, slot }) }; }
const editions = [row("2026-11-28", "morning"), row("2026-11-26", "evening"), row("2026-11-27", "evening"), row("2026-11-27", "morning")];
describe("edition adjacency and pager", () => {
  it("EP1 selects the nearest issue on each side in date and slot order", async () => {
    const { getAdjacentEditions } = await import("@/lib/hub/editions");
    const { EditionPager } = await import("@/components/hub/EditionPager");
    for (const [current, previous, next] of [[editions[2]!, editions[3]!, editions[0]!], [editions[3]!, editions[1]!, editions[2]!]]) {
      const adjacent = getAdjacentEditions(editions, current!);
      expect(adjacent.previous).toMatchObject({ date: previous!.date, slot: previous!.slot });
      expect(adjacent.next).toMatchObject({ date: next!.date, slot: next!.slot });
      const html = renderToStaticMarkup(React.createElement(EditionPager, { ...adjacent, nextEditionAt: null }));
      expect(html).toMatch(new RegExp(`<a\\b[^>]*href="/e/${previous!.date}/${previous!.slot}"[^>]*>[^<]*Previous[^<]*</a>`));
      expect(html).toMatch(new RegExp(`<a\\b[^>]*href="/e/${next!.date}/${next!.slot}"[^>]*>[^<]*Next[^<]*</a>`));
    }
  });
  it("EP2 shows the newest issue's own next time without a Next link", async () => {
    const { EditionPager } = await import("@/components/hub/EditionPager");
    const html = renderToStaticMarkup(React.createElement(EditionPager, { previous: editions[2], next: null, nextEditionAt: "2026-11-28T15:45:00Z" }));
    expect(html).toContain("Next edition at 9:45 AM CT");
    expect(html).not.toMatch(/<a\b[^>]*>[^<]*Next/);
    const noTime = renderToStaticMarkup(React.createElement(EditionPager, { previous: editions[2], next: null, nextEditionAt: null }));
    expect(noTime).not.toContain("Next edition at");
  });
  it("EP3 omits Previous for the oldest issue and always links All editions", async () => {
    const { getAdjacentEditions } = await import("@/lib/hub/editions");
    const { EditionPager } = await import("@/components/hub/EditionPager");
    const adjacent = getAdjacentEditions(editions, editions[1]!);
    expect(adjacent.previous).toBeNull();
    const html = renderToStaticMarkup(React.createElement(EditionPager, { ...adjacent, nextEditionAt: null }));
    expect(html).not.toContain("Previous");
    expect(html).toMatch(/<a\b[^>]*href="\/archive"[^>]*>All editions<\/a>/);
    const only = renderToStaticMarkup(React.createElement(EditionPager, { previous: null, next: null, nextEditionAt: null }));
    expect(only).toMatch(/<a\b[^>]*href="\/archive"[^>]*>All editions<\/a>/);
  });
  it("EP4 skips hostile date and slot rows before choosing adjacent links", async () => {
    const { getAdjacentEditions } = await import("@/lib/hub/editions");
    const { EditionPager } = await import("@/components/hub/EditionPager");
    const hostile = [row("//evil.example", "morning"), row("2026-11-27/../../x", "evening"), row("2026-11-27", "https://evil.example"), row("2026-11-27", "morning?x=1")];
    const adjacent = getAdjacentEditions([...editions, ...hostile], editions[3]!);
    expect(adjacent.previous).toMatchObject({ date: "2026-11-26", slot: "evening" });
    expect(adjacent.next).toMatchObject({ date: "2026-11-27", slot: "evening" });
    const html = renderToStaticMarkup(React.createElement(EditionPager, { ...adjacent, nextEditionAt: null }));
    expect(html).not.toMatch(/evil|\.\.\/|morning\?x/);
  });
  it("EP6 reads the nearest earlier and later editions directly, for an edition outside any recent window", async () => {
    const { default: EditionPage } = await import("@/app/e/[date]/[slot]/page");
    vi.stubEnv("ALLOWED_EMAIL", "reader@example.com");
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
    const stored = archiveOfDays("2025-01-01", 400).filter((ref) =>
      ref.date !== "2025-02-05" && !(ref.date === "2025-02-04" && ref.slot === "evening"));
    expect(stored.length).toBeGreaterThan(700);
    const cases: Array<[Ref, Ref | null, Ref | null]> = [
      [{ date: "2025-02-04", slot: "morning" }, { date: "2025-02-03", slot: "evening" }, { date: "2025-02-06", slot: "morning" }],
      [{ date: "2025-02-06", slot: "morning" }, { date: "2025-02-04", slot: "morning" }, { date: "2025-02-06", slot: "evening" }],
      [{ date: "2025-02-06", slot: "evening" }, { date: "2025-02-06", slot: "morning" }, { date: "2025-02-07", slot: "morning" }],
      [{ date: "2025-01-01", slot: "morning" }, null, { date: "2025-01-01", slot: "evening" }],
    ];
    for (const [current, previous, next] of cases) {
      const label = `${current.date} ${current.slot}`;
      const fake = queryEngine(stored);
      createClientMock.mockResolvedValue(fake.client);
      const html = renderToStaticMarkup(await EditionPage({ params: Promise.resolve(current) }));
      const pager = html.match(/<nav class="hub-pager"[\s\S]*?<\/nav>/)?.[0] ?? "";
      const folio = html.match(/<div class="hub-folio-left">[\s\S]*?<\/div>/)?.[0] ?? "";
      expect(pager.match(/href="([^"]*)"[^>]*>‹ Previous/)?.[1] ?? null, label).toBe(previous && `/e/${previous.date}/${previous.slot}`);
      expect(pager.match(/href="([^"]*)"[^>]*>Next ›/)?.[1] ?? null, label).toBe(next && `/e/${next.date}/${next.slot}`);
      expect(folio.match(/class="hub-folio-hop" href="([^"]*)"/)?.[1] ?? null, label).toBe(previous && `/e/${previous.date}/${previous.slot}`);

      const lookups = fake.queries.filter((query) => query.table === "editions" && query.or);
      expect(lookups, label).toHaveLength(2);
      expect(lookups.map((query) => query.or).sort(), label).toEqual(
        [
          adjacentFilter({ date: current.date, slot: current.slot as Slot }, "next"),
          adjacentFilter({ date: current.date, slot: current.slot as Slot }, "previous"),
        ].sort(),
      );
      for (const query of lookups) {
        expect(query.limit, label).toBeLessThanOrEqual(10);
        expect(query.orders[0]?.[0], label).toBe("date");
        expect(query.orders[1]?.[0], label).toBe("slot");
      }
    }
  });
});

describe("edition page account menu", () => {
  it("HF6 names the newest edition under Latest edition and the page's own edition as Reading", async () => {
    const { default: EditionPage } = await import("@/app/e/[date]/[slot]/page");
    vi.stubEnv("ALLOWED_EMAIL", "reader@example.com");
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
    const stored = archiveOfDays("2026-11-20", 9).filter((ref) => !(ref.date === "2026-11-28" && ref.slot === "evening"));
    const menuNote = (html: string) => html.match(/<a class="hub-account-link" href="\/">([\s\S]*?)<\/a>/)?.[1] ?? "";

    createClientMock.mockResolvedValue(queryEngine(stored).client);
    const older = menuNote(renderToStaticMarkup(await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot: "evening" }) })));
    expect(older).toContain("Sat, Nov 28 · Morning");
    expect(older).toContain("Reading: Tue, Nov 24 · Evening");

    const fake = queryEngine(stored);
    createClientMock.mockResolvedValue(fake.client);
    const newest = menuNote(renderToStaticMarkup(await EditionPage({ params: Promise.resolve({ date: "2026-11-28", slot: "morning" }) })));
    expect(newest).toContain("Sat, Nov 28 · Morning");
    expect(newest).not.toContain("Reading:");
    expect(fake.queries.filter((query) => query.table === "editions")).toHaveLength(3);
  });
  it("HF7 a failed later-edition lookup never names the edition on screen as the latest", async () => {
    const { default: EditionPage } = await import("@/app/e/[date]/[slot]/page");
    vi.stubEnv("ALLOWED_EMAIL", "reader@example.com");
    vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
    const stored = archiveOfDays("2026-11-20", 9).filter((ref) => !(ref.date === "2026-11-28" && ref.slot === "evening"));
    const menuNote = (html: string) => html.match(/<a class="hub-account-link" href="\/">([\s\S]*?)<\/a>/)?.[1] ?? "";
    const isLater = (query: RecordedQuery) => query.or?.startsWith("date.gt.") ?? false;
    const isLatest = (query: RecordedQuery) =>
      query.or === null && query.conditions.length === 0 && query.limit === HUB_EDITIONS_LIMIT;
    const render = async (fail: (query: RecordedQuery) => Failure, slot = "evening") => {
      createClientMock.mockResolvedValue(queryEngine(stored, fail).client);
      return menuNote(renderToStaticMarkup(await EditionPage({ params: Promise.resolve({ date: "2026-11-24", slot }) })));
    };

    for (const failure of ["error", "throw"] as const) {
      const both = await render((query) => (isLater(query) || isLatest(query) ? failure : null));
      expect(both, failure).toContain("The newest issue");
      expect(both, failure).not.toContain("Tue, Nov 24");
      expect(both, failure).not.toContain("Reading:");

      const laterOnly = await render((query) => (isLater(query) ? failure : null));
      expect(laterOnly, failure).toContain("Sat, Nov 28 · Morning");
      expect(laterOnly, failure).toContain("Reading: Tue, Nov 24 · Evening");
    }
  });
});

type Ref = { date: string; slot: string };

function archiveOfDays(start: string, days: number): Ref[] {
  const refs: Ref[] = [];
  const first = Date.parse(`${start}T00:00:00Z`);
  for (let day = 0; day < days; day += 1) {
    const date = new Date(first + day * 86_400_000).toISOString().slice(0, 10);
    refs.push({ date, slot: "morning" }, { date, slot: "evening" });
  }
  return refs;
}

type Cell = Record<string, unknown>;
type Condition = (cell: Cell) => boolean;

function compare(left: unknown, right: unknown, column?: string): number {
  if (column === "slot") {
    const rank = (value: unknown) => SLOT_RANK[String(value)] ?? 0;
    return rank(left) - rank(right);
  }
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseCondition(text: string): Condition {
  if (text.startsWith("and(") && text.endsWith(")")) {
    const all = splitTopLevel(text.slice(4, -1)).map(parseCondition);
    return (cell) => all.every((condition) => condition(cell));
  }
  const [column, op, ...rest] = text.split(".");
  const value = rest.join(".");
  const tests: Record<string, (order: number) => boolean> = {
    eq: (order) => order === 0, lt: (order) => order < 0, gt: (order) => order > 0,
    lte: (order) => order <= 0, gte: (order) => order >= 0,
  };
  const test = tests[op ?? ""];
  if (!column || !test) throw new Error(`unsupported filter ${text}`);
  return (cell) => test(compare(cell[column], value));
}

interface RecordedQuery {
  table: string;
  conditions: Condition[];
  or: string | null;
  orders: Array<[string, boolean]>;
  limit: number | null;
  single: boolean;
}

type Failure = "error" | "throw" | null;

function queryEngine(refs: Ref[], fail: (query: RecordedQuery) => Failure = () => null) {
  const table = refs.map((ref) => ({ id: `${ref.date}-${ref.slot}`, ...ref, style: "B", payload: buildValidEdition(ref) }));
  const queries: RecordedQuery[] = [];
  function run(query: RecordedQuery): Cell[] {
    if (query.table !== "editions") return [];
    let found: Cell[] = table.filter((cell) => query.conditions.every((condition) => condition(cell)));
    found = [...found].sort((a, b) => {
      for (const [column, ascending] of query.orders) {
        const order = compare(a[column], b[column], column);
        if (order !== 0) return ascending ? order : -order;
      }
      return 0;
    });
    return query.limit === null ? found : found.slice(0, query.limit);
  }
  function from(name: string) {
    const query: RecordedQuery = { table: name, conditions: [], or: null, orders: [], limit: null, single: false };
    queries.push(query);
    const builder = {
      select: () => builder,
      eq(column: string, value: unknown) { query.conditions.push((cell) => cell[column] === value); return builder; },
      or(filter: string) {
        query.or = filter;
        const any = splitTopLevel(filter).map(parseCondition);
        query.conditions.push((cell) => any.some((condition) => condition(cell)));
        return builder;
      },
      order(column: string, options?: { ascending?: boolean }) { query.orders.push([column, options?.ascending ?? true]); return builder; },
      limit(count: number) { query.limit = count; return builder; },
      async maybeSingle() {
        query.single = true;
        const failure = fail(query);
        if (failure === "throw") throw new Error("lookup threw");
        if (failure === "error") return { data: null, error: { message: "lookup failed" } };
        return { data: run(query)[0] ?? null, error: null };
      },
      then(resolve: (value: { data: Cell[] | null; error: unknown }) => unknown, reject: (reason: unknown) => unknown) {
        const failure = fail(query);
        if (failure === "throw") return Promise.reject(new Error("lookup threw")).then(resolve, reject);
        const result = failure === "error" ? { data: null, error: { message: "lookup failed" } } : { data: run(query), error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "reader-id", email: "reader@example.com", app_metadata: {} } }, error: null }) },
    from,
  };
  return { client, queries };
}

afterEach(() => { vi.unstubAllEnvs(); });
