import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { buildValidEdition, buildValidStory, TEST_APP_ORIGIN } from "./publish-fixtures";

const { createClientMock, redirectMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  redirectMock: vi.fn((location: string): never => { throw Object.assign(new Error("NEXT_REDIRECT"), { location }); }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("@/lib/db/taste-reader", () => ({ getTasteReader: vi.fn(() => { throw new Error("Pages must read as the signed-in reader"); }) }));

const EMAIL = "owner@example.com";
interface Row { id: string; date: string; slot: string; style: string; payload: Record<string, unknown> }
function row(date: string, slot: string, headline = `${date} ${slot}`, nextEditionAt: string | null = null): Row {
  return { id: `${date}-${slot}`, date, slot, style: "B", payload: buildValidEdition({ date, slot, nextEditionAt, sections: [{ key: "front", title: "Front Page", stories: [buildValidStory("front-lead", { headline })] }] }) };
}
function setup(
  options: {
    rows?: Row[];
    email?: string | null;
    error?: unknown;
    throws?: boolean;
    scheduleSlots?: string[];
  } = {},
) {
  const orders: Array<[string, boolean | undefined]> = [];
  const limits: number[] = [];
  const filters: Array<[string, unknown]> = [];
  const select = vi.fn();
  let verified = false;
  const getUser = vi.fn(async () => {
    verified = true;
    return { data: { user: options.email === null ? null : { id: "server-reader-id", email: options.email ?? EMAIL, app_metadata: { provider: "google" } } }, error: null };
  });
  const builder = {
    select: (columns: string) => { select(columns); return builder; },
    eq: (column: string, value: unknown) => { filters.push([column, value]); return builder; },
    order: (column: string, opts: { ascending?: boolean } = {}) => { orders.push([column, opts.ascending]); return builder; },
    limit: (n: number) => { limits.push(n); return builder; },
    maybeSingle: async () => { const result = await resultPromise(); return { ...result, data: result.data?.[0] ?? null }; },
    then(resolve: (value: { data: Row[] | null; error: unknown }) => unknown, reject: (reason: unknown) => unknown) { return resultPromise().then(resolve, reject); },
  };
  function resultPromise() {
    if (options.throws) return Promise.reject(new Error("private database failure"));
    let rows = [...(options.rows ?? [])].filter((r) => filters.every(([key, value]) => r[key as keyof Row] === value));
    rows.sort((a, b) => {
      for (const [column, ascending] of orders) {
        const left = String(a[column as keyof Row]); const right = String(b[column as keyof Row]);
        if (left !== right) return (left < right ? -1 : 1) * (ascending === false ? -1 : 1);
      }
      return 0;
    });
    if (limits.length) rows = rows.slice(0, limits[limits.length - 1]);
    return Promise.resolve({ data: options.error ? null : rows, error: options.error ?? null });
  }
  const readerConfigBuilder = {
    select() {
      return readerConfigBuilder;
    },
    eq() {
      return readerConfigBuilder;
    },
    maybeSingle() {
      return Promise.resolve({
        data: {
          id: "default",
          sections: [
            { id: "front", label: "Front Page", enabled: true, xHandles: [], storyCap: 5 },
            { id: "ai", label: "AI & Tech", enabled: true, xHandles: [], storyCap: 4 },
            { id: "baseball", label: "Baseball", enabled: true, xHandles: [], storyCap: 4 },
            { id: "faith", label: "Faith", enabled: true, xHandles: [], storyCap: 4 },
            { id: "markets", label: "Markets", enabled: true, xHandles: [], storyCap: 4 },
            { id: "people", label: "Your People", enabled: true, xHandles: [], storyCap: 4 },
          ],
          never_miss_handles: [],
          schedule_slots: options.scheduleSlots ?? ["morning", "evening"],
          timezone: "America/Chicago",
          style_mode: "auto",
          reading_theme: "system",
          muted_topics: [],
          editors_note: "",
        },
        error: null,
      });
    },
  };
  const from = vi.fn((table: string) => {
    expect(verified).toBe(true);
    if (table === "reader_config") return readerConfigBuilder;
    expect(table).toBe("editions");
    return builder;
  });
  createClientMock.mockResolvedValue({ auth: { getUser, getSession: vi.fn(() => { throw new Error("Use getUser"); }) }, from });
  return { from, getUser, orders, limits, select };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN); vi.stubEnv("ALLOWED_EMAIL", EMAIL); });
afterEach(() => { vi.unstubAllEnvs(); });

import ArchivePage from "@/app/archive/page";
import { editionTitle, UNTITLED_EDITION } from "@/lib/editions";
type Search = Record<string, string | string[] | undefined>;
const page: (props: { searchParams: Promise<Search> }) => Promise<React.ReactElement> = ArchivePage;
async function render(rows: Row[], search: Search = {}, options: { error?: unknown; throws?: boolean } = {}) {
  const fake = setup({ rows, ...options });
  const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(search) }));
  return { html, fake };
}
function dateRow(html: string, date: string) {
  const found = html.match(new RegExp(String.raw`<article\b[^>]*data-archive-date="${date}"[^>]*>[\s\S]*?</article>`))?.[0];
  expect(found, `date row ${date}`).toBeDefined();
  return found!;
}
const rows = [row("2026-10-31", "evening", "October close"), row("2026-11-27", "morning", "Friday morning"), row("2026-11-25", "evening", "Wednesday evening"), row("2026-11-27", "evening", "Friday evening")];
describe("archive", () => {
  it("extracts editionTitle with the existing Untitled fallback", () => {
    expect(UNTITLED_EDITION).toBe("Untitled edition");
    expect(editionTitle(buildValidEdition())).toBe("Fed holds steady as yields settle");
    for (const payload of [null, {}, { sections: [{ stories: [] }] }]) expect(editionTitle(payload)).toBe("Untitled edition");
  });
  it("AR1 checks server identity before any editions read", async () => {
    for (const email of [null, "other@example.com"]) {
      const fake = setup({ email });
      await expect(page({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.from).not.toHaveBeenCalled();
    }
    const { fake } = await render(rows);
    expect(fake.getUser.mock.invocationCallOrder[0]).toBeLessThan(fake.from.mock.invocationCallOrder[0]!);
  });
  it("AR2 groups real dates newest first under months with two edition cells", async () => {
    const { ArchiveView } = await import("@/components/hub/ArchiveView");
    const { groupArchiveEditions } = await import("@/lib/hub/editions");
    expect(typeof ArchiveView).toBe("function");
    const groups = groupArchiveEditions(rows);
    expect(groups.map((group: { month: string }) => group.month)).toEqual(["2026-11", "2026-10"]);
    expect(groups[0].dates.map((item: { date: string }) => item.date)).toEqual(["2026-11-27", "2026-11-25"]);
    expect(groups[0].dates[0]).toMatchObject({ morning: { id: "2026-11-27-morning" }, evening: { id: "2026-11-27-evening" } });
    const { html, fake } = await render(rows);
    expect(fake.select.mock.calls[0]?.[0]).toContain("payload");
    expect(fake.orders).toEqual([["date", false], ["slot", true]]);
    expect(fake.limits).toEqual([200]);
    expect(html).toContain("November 2026"); expect(html).toContain("October 2026");
    expect(html.indexOf("November 2026")).toBeLessThan(html.indexOf("October 2026"));
    expect(html.indexOf('data-archive-date="2026-11-27"')).toBeLessThan(html.indexOf('data-archive-date="2026-11-25"'));
    expect(html.indexOf('data-archive-date="2026-11-25"')).toBeLessThan(html.indexOf('data-archive-date="2026-10-31"'));
    for (const date of ["2026-11-27", "2026-11-25", "2026-10-31"]) {
      const article = dateRow(html, date);
      expect(article).toContain('data-slot="morning"'); expect(article).toContain('data-slot="evening"');
      expect(article).toContain("Morning"); expect(article).toContain("Evening");
      for (const edition of rows.filter((item) => item.date === date)) {
        expect(article).toContain(`href="/e/${date}/${edition.slot}"`);
        expect(article).toContain(editionTitle(edition.payload));
      }
    }
    const escaped = await render([row("2026-11-27", "morning", "<script>alert(1)</script>")]);
    expect(escaped.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(escaped.html).not.toContain("<script>alert(1)</script>");
    const untitled = row("2026-11-27", "morning"); untitled.payload = {};
    expect((await render([untitled])).html).toContain("Untitled edition");
  });
  it("AR3 filters slots with fixed links and treats all other values as ALL", async () => {
    for (const slot of [undefined, "morning", "evening", "x", "MORNING", ["morning", "evening"], "<script>"]) {
      const { html } = await render(rows, { slot });
      const active = slot === "morning" || slot === "evening" ? slot : null;
      const rail = dateRow(html, "2026-11-27");
      for (const candidate of ["morning", "evening"]) {
        expect(rail.includes(`data-slot="${candidate}"`)).toBe(active === null || active === candidate);
      }
      for (const href of ["/archive", "/archive?slot=morning", "/archive?slot=evening"]) expect(html).toContain(`href="${href}"`);
      const filterNav = html.match(/<nav\b[^>]*aria-label="Filter editions"[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
      const activeLink = filterNav.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? [];
      expect(activeLink).toHaveLength(1);
      expect(activeLink[0]).toContain(`href="${active ? `/archive?slot=${active}` : "/archive"}"`);
      expect(html.match(/<a\b[^>]*>ARCHIVE<\/a>/)?.[0]).toContain('aria-current="page"');
      expect(html).not.toContain("<script>");
    }
  });
  it("AR4 shows the newest edition date, slot, title and read link in Latest", async () => {
    const { html } = await render(rows);
    const latest = html.match(/<section\b[^>]*aria-label="Latest edition"[^>]*>[\s\S]*?<\/section>/)?.[0];
    expect(latest).toBeDefined();
    expect(latest).toMatch(/Nov(?:ember)? 27/);
    expect(latest).toContain("Evening"); expect(latest).toContain("Friday evening");
    expect(latest).toMatch(/<a\b[^>]*href="\/e\/2026-11-27\/evening"[^>]*>READ EDITION[^<]*<\/a>/);
  });
  it("AR5 shows arrival only for a missing later slot on the newest date", async () => {
    for (const time of ["2026-11-28T01:45:00Z", null]) {
      const { html } = await render([row("2026-11-27", "morning", "Newest morning", time), row("2026-11-25", "morning"), row("2026-11-24", "evening")]);
      const newest = dateRow(html, "2026-11-27");
      if (time) expect(newest).toContain("Arrives at 7:45 PM CT");
      else expect(newest).not.toContain("Arrives at");
      expect(dateRow(html, "2026-11-25")).toContain("No evening edition");
      expect(dateRow(html, "2026-11-24")).toContain("No morning edition");
      expect(dateRow(html, "2026-11-25")).not.toContain("Arrives");
      expect(dateRow(html, "2026-11-24")).not.toContain("Arrives");
    }
    const { html } = await render([row("2026-11-27", "evening", "Newest evening", "2026-11-28T12:30:00Z")]);
    expect(dateRow(html, "2026-11-27")).toContain("No morning edition");
    expect(dateRow(html, "2026-11-27")).not.toContain("Arrives");
  });
  it("AR6 never fabricates a row for a gap day", async () => {
    const { html } = await render(rows);
    const linkedDates = [...html.matchAll(/href="\/e\/(\d{4}-\d{2}-\d{2})\/(?:morning|evening)"/g)].map((match) => match[1]);
    expect([...new Set(linkedDates)].sort()).toEqual(["2026-10-31", "2026-11-25", "2026-11-27"]);
    expect(html).not.toContain("2026-11-26");
    expect(html).not.toMatch(/Nov(?:ember)? 26/);
  });
  it("AR7 renders empty and read failure states", async () => {
    expect((await render([])).html).toContain("No editions yet.");
    for (const options of [{ error: new Error("private database failure") }, { throws: true }]) {
      const { html } = await render(rows, {}, options);
      expect(html).toContain("The archive could not be loaded.");
      expect(html).not.toContain("private database failure");
    }
  });
  it("AR8 skips invalid database dates and slots instead of linking them", async () => {
    const { html } = await render([...rows, row("//evil.example", "morning"), row("2026-11-27/../../x", "morning"), row("2026-11-28", "https://evil.example"), row("2026-11-28", "morning?x=1")]);
    expect(html).not.toMatch(/evil|\.\.\/|morning\?x/);
    expect(html.match(/data-archive-date=/g)).toHaveLength(3);
  });
  it("AR9 uses a 3-column grid (date + morning + evening) when midday is off and absent", async () => {
    const { html } = await render(rows);
    const article = dateRow(html, "2026-11-27");
    expect(article).toContain("hub-cols-2");
    expect(article).not.toContain("hub-cols-3");
    expect(html).not.toContain("No midday edition");
    expect(html).not.toContain("Midday edition");
    expect(html).not.toContain("/archive?slot=midday");
  });
  it("AR10 uses a 4-column grid (date + 3 slots) when midday is scheduled or in the archive", async () => {
    const middayRows = [
      row("2026-12-23", "morning", "Morning headline"),
      row("2026-12-23", "midday", "Midday headline"),
      row("2026-12-23", "evening", "Evening headline"),
    ];
    const { archiveDisplaySlots } = await import("@/lib/hub/editions");
    const { DEFAULT_READER_CONFIG } = await import("@/lib/reader-config/defaults");
    expect(archiveDisplaySlots(DEFAULT_READER_CONFIG, middayRows)).toEqual(["morning", "midday", "evening"]);
    const threeSlotConfig = {
      ...DEFAULT_READER_CONFIG,
      scheduleSlots: ["morning", "midday", "evening"] as Array<"morning" | "midday" | "evening">,
    };
    expect(archiveDisplaySlots(threeSlotConfig, [])).toEqual(["morning", "midday", "evening"]);

    const fake = setup({ rows: middayRows, scheduleSlots: ["morning", "midday", "evening"] });
    const html = renderToStaticMarkup(
      await page({ searchParams: Promise.resolve({}) }),
    );
    expect(fake.from).toHaveBeenCalled();
    const article = dateRow(html, "2026-12-23");
    expect(article).toContain("hub-cols-3");
    expect(article).toContain('data-slot="midday"');
    expect(article).toContain("Midday headline");
    expect(html).toContain("/archive?slot=midday");
  });
  it("AR11 shows only the enabled single slot column when the reader schedules one edition", async () => {
    const fake = setup({ rows: [row("2026-11-27", "evening")], scheduleSlots: ["evening"] });
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({}) }));
    expect(fake.from).toHaveBeenCalled();
    const article = dateRow(html, "2026-11-27");
    expect(article).toContain("hub-cols-1");
    expect(article).not.toContain('data-slot="morning"');
    expect(article).toContain('data-slot="evening"');
  });
});
