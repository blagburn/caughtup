import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import * as taste from "@/lib/taste/summary";
import { buildValidEdition, buildValidStory, TEST_APP_ORIGIN } from "./publish-fixtures";

const { createClientMock, redirectMock, refresh } = vi.hoisted(() => ({
  createClientMock: vi.fn(), refresh: vi.fn(),
  redirectMock: vi.fn((location: string): never => { throw Object.assign(new Error("NEXT_REDIRECT"), { location }); }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({ redirect: redirectMock, useRouter: () => ({ refresh }) }));
vi.mock("@/lib/db/taste-reader", () => ({ getTasteReader: vi.fn(() => { throw new Error("Settings must use the reader's session"); }) }));

const EMAIL = "owner@example.com";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-11-28T18:00:00Z");
const KEYS = ["front", "ai", "baseball", "faith", "markets", "people"] as const;
interface VoteRow {
  id: string; user_id: string; edition_id: string; story_key: string; section_key: string; vote: string; updated_at: string;
  editions: { date: string; slot: string; payload: Record<string, unknown> };
}
function vote(index: number, overrides: Partial<VoteRow> = {}): VoteRow {
  const key = `story-${index}`;
  const section = KEYS[index % KEYS.length]!;
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`, user_id: USER_ID, edition_id: "fixture-edition", story_key: key, section_key: section,
    vote: index % 2 === 0 ? "more" : "less", updated_at: new Date(NOW.getTime() - index * 3600_000).toISOString(),
    editions: { date: "2026-11-27", slot: "evening", payload: buildValidEdition({ sections: [{ key: section, title: section, stories: [buildValidStory(key, { headline: `Recent headline ${index}`, kicker: "Fixture kicker", sources: [{ handle: "@fixture_source" }] })] }] }) },
    ...overrides,
  };
}
function setup(options: { email?: string | null; userId?: string; provider?: string; rows?: VoteRow[]; error?: unknown; throws?: boolean } = {}) {
  const filters: Array<[string, unknown]> = [];
  const bounds: Array<[string, string]> = [];
  const orders: Array<[string, boolean | undefined]> = [];
  const limits: number[] = [];
  const selects: string[] = [];
  let verified = false;
  const getUser = vi.fn(async () => {
    verified = true;
    return { data: { user: options.email === null ? null : { id: options.userId ?? USER_ID, email: options.email ?? EMAIL, app_metadata: { provider: options.provider ?? "google" } } }, error: null };
  });
  const builder = {
    select(columns: string) { selects.push(columns); return builder; },
    eq(key: string, value: unknown) { filters.push([key, value]); return builder; },
    gte(key: string, value: string) { bounds.push([key, value]); return builder; },
    order(key: string, options: { ascending?: boolean } = {}) { orders.push([key, options.ascending]); return builder; },
    limit(n: number) { limits.push(n); return builder; },
    then(resolve: (value: { data: VoteRow[] | null; error: unknown }) => unknown, reject: (reason: unknown) => unknown) {
      let rows = [...(options.rows ?? [])].filter((row) => filters.every(([key, value]) => row[key as keyof VoteRow] === value) && bounds.every(([key, value]) => String(row[key as keyof VoteRow]) >= value));
      if (orders.length) rows.sort((a, b) => {
        for (const [key, ascending] of orders) {
          const left = String(a[key as keyof VoteRow]); const right = String(b[key as keyof VoteRow]);
          if (left !== right) return (left < right ? -1 : 1) * (ascending === false ? -1 : 1);
        }
        return 0;
      });
      if (limits.length) rows = rows.slice(0, limits[limits.length - 1]);
      return (options.throws ? Promise.reject(new Error("private database error")) : Promise.resolve({ data: options.error ? null : rows, error: options.error ?? null })).then(resolve, reject);
    },
  };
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
          schedule_slots: ["morning", "evening"],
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
    expect(table).toBe("taste_votes");
    return builder;
  });
  createClientMock.mockResolvedValue({ auth: { getUser, getSession: vi.fn(() => { throw new Error("Use getUser"); }) }, from });
  return { from, getUser, filters, bounds, orders, limits, selects };
}
async function render(options: Parameters<typeof setup>[0] = {}) {
  const { default: SettingsPage } = await import("@/app/settings/page");
  const fake = setup(options);
  return { html: renderToStaticMarkup(await SettingsPage()), fake };
}
function block(html: string, id: string) {
  const found = html.match(new RegExp(`<section\\b[^>]*id="${id}"[^>]*>[\\s\\S]*?</section>`))?.[0];
  expect(found, id).toBeDefined();
  return found!;
}
function count(html: string, kind: string, n: number) {
  expect(html).toMatch(new RegExp(`<[^>]+data-taste-count="${kind}"[^>]*>\\s*${n}\\s*</`));
}
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN); vi.stubEnv("ALLOWED_EMAIL", EMAIL);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("settings", () => {
  it("ST1 checks server identity before reads and scopes votes to getUser's id", async () => {
    const { default: SettingsPage } = await import("@/app/settings/page");
    for (const email of [null, "other@example.com"]) {
      const fake = setup({ email });
      await expect(SettingsPage()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
      expect(fake.from).not.toHaveBeenCalled();
      expect(fake.getUser).toHaveBeenCalledOnce();
    }
    const { fake } = await render({ userId: "server-user-id" });
    expect(fake.from).toHaveBeenCalledWith("reader_config");
    expect(fake.from).toHaveBeenCalledWith("taste_votes");
    expect(fake.filters).toContainEqual(["user_id", "server-user-id"]);
    expect(fake.getUser.mock.invocationCallOrder[0]).toBeLessThan(fake.from.mock.invocationCallOrder[0]!);
  });
  it("ST2 renders Schedule, Taste taps, Sections and Account in order with anchor links", async () => {
    const { SettingsView } = await import("@/components/hub/SettingsView");
    expect(typeof SettingsView).toBe("function");
    const { html } = await render();
    let previous = -1;
    for (const [id, title] of [
      ["reader-sections", "Sections &amp; sources"],
      ["never-miss", "Never miss"],
      ["reader-personalization", "Personalization"],
      ["reader-schedule", "Schedule &amp; timezone"],
      ["reader-style", "Newspaper theme"],
      ["taste", "Taste taps"],
      ["account", "Account"],
    ]) {
      expect(html).toContain(`href="#${id}"`);
      const index = html.indexOf(`id="${id}"`);
      expect(index).toBeGreaterThan(previous); previous = index;
      expect(block(html, id!)).toContain(title);
    }
    expect(html).toContain("ON THIS PAGE");
    expect(html).toContain('href="/archive"');
    expect(html).toContain("<details");
  });
  it("ST3 renders editable reader schedule controls", async () => {
    const { html } = await render();
    const schedule = block(html, "reader-schedule");
    expect(schedule).toContain("Morning");
    expect(schedule).toContain("America/Chicago");
    expect(html).toContain("Save reader settings");
    expect(html).toContain("Run setup guide");
    expect(html).toContain('href="/onboarding"');
    expect(html).toContain("hub-head-actions");
  });
  it("ST4 uses the 30-day summary, top handles and the newest 20 removable vote ids", async () => {
    const { readSettingsData } = await import("@/lib/hub/settings-data");
    expect(typeof readSettingsData).toBe("function");
    const summary = vi.spyOn(taste, "buildTasteSummary");
    const rows = Array.from({ length: 24 }, (_, i) => vote(i));
    const old = vote(99, { updated_at: "2026-10-28T18:00:00Z" });
    const duplicate = vote(0, { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", updated_at: "2026-11-26T18:00:00Z", vote: "less" });
    const { html, fake } = await render({ rows: [old, ...rows.toReversed(), duplicate] });
    expect(fake.bounds).toEqual([["updated_at", "2026-10-29T18:00:00.000Z"]]);
    expect(fake.selects[0]).toContain("id"); expect(fake.selects[0]).toMatch(/editions.*date.*slot.*payload/);
    expect(summary).toHaveBeenCalled();
    expect(summary.mock.calls[0]?.[1]).toMatchObject({ windowDays: 30 });
    const taps = block(html, "taste");
    count(taps, "total", 24); count(taps, "more", 12); count(taps, "less", 12);
    expect(taps).toContain("@fixture_source");
    const items = taps.match(/<li\b[^>]*data-vote-id="[^"]+"[^>]*>[\s\S]*?<\/li>/g) ?? [];
    expect(items).toHaveLength(20);
    for (let i = 0; i < 20; i++) {
      expect(items[i]).toContain(`data-vote-id="${rows[i]!.id}"`);
      expect(items[i]).toContain(`Recent headline ${i}`);
      expect(items[i]).toMatch(/<button\b[^>]*>Remove<\/button>/);
      expect(items[i]).toMatch(new RegExp(`<button\\b[^>]*data-remove-vote-id="${rows[i]!.id}"`));
    }
    expect(taps).not.toContain(old.id); expect(taps).not.toContain(duplicate.id);
  });
  it("ST5 shows all six section taste counts in the sections block", async () => {
    const { html } = await render({ rows: Array.from({ length: 6 }, (_, i) => vote(i)) });
    const sections = block(html, "sections");
    expect(sections).not.toMatch(/<(input|select|button)\b|role="switch"/);
    for (const [i, key] of KEYS.entries()) {
      const section = sections.match(new RegExp(`<li\\b[^>]*data-section-key="${key}"[^>]*>[\\s\\S]*?</li>`))?.[0];
      expect(section, key).toBeDefined();
      expect(section).toContain(key === "front" ? "ALWAYS ON" : "INCLUDED");
      if (key === "front") expect(section).toContain("Front Page");
      count(section!, "more", i % 2 === 0 ? 1 : 0); count(section!, "less", i % 2 === 0 ? 0 : 1);
    }
    expect(sections.match(/ALWAYS ON/g)).toHaveLength(1);
    expect(sections.match(/INCLUDED/g)).toHaveLength(5);
  });
  it("ST6 shows the server email, method label and POST sign-out form", async () => {
    for (const [provider, label] of [["google", "Google"], ["email", "Email link"], ["other", "Signed in"]]) {
      const { html } = await render({ provider });
      const account = block(html, "account");
      expect(account).toContain(EMAIL); expect(account).toContain(label);
      const form = account.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0];
      expect(form).toContain('action="/auth/signout"'); expect(form).toContain('method="post"');
      expect(form).toMatch(/<button\b[^>]*type="submit"[^>]*>Sign out<\/button>/);
      expect(account).not.toMatch(/<a\b[^>]*href="\/auth\/signout"/);
    }
  });
  it("ST7 renders zero counts and a fixed message on vote read errors and throws", async () => {
    for (const options of [{ error: new Error("private database error") }, { throws: true }]) {
      const { html } = await render(options);
      expect(html).toContain("Taste taps could not be loaded.");
      const taps = block(html, "taste");
      for (const key of ["total", "more", "less"]) count(taps, key, 0);
      expect(taps).not.toContain("data-vote-id");
      expect(html).not.toContain("private database error");
    }
  });
});
