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
function setup(options: { rows?: Row[]; email?: string | null; error?: unknown; throws?: boolean } = {}) {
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
  const from = vi.fn((table: string) => { expect(verified).toBe(true); expect(table).toBe("editions"); return builder; });
  createClientMock.mockResolvedValue({ auth: { getUser, getSession: vi.fn(() => { throw new Error("Use getUser"); }) }, from });
  return { from, getUser, orders, limits, select };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN); vi.stubEnv("ALLOWED_EMAIL", EMAIL); });
afterEach(() => { vi.unstubAllEnvs(); });

import Home from "@/app/page";
const visit = () => Promise.resolve().then(() => Home());
describe("home redirect", () => {
  it("HR1 checks server identity before reading editions", async () => {
    for (const email of [null, "other@example.com"]) {
      const fake = setup({ email });
      await expect(visit()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/signin` });
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.from).not.toHaveBeenCalled();
    }
  });
  it("HR2 redirects to the newest date with evening ahead of morning", async () => {
    const { getLatestEdition, readHubEditions } = await import("@/lib/hub/editions");
    expect(typeof readHubEditions).toBe("function");
    expect(getLatestEdition([row("2026-11-27", "morning"), row("2026-11-26", "evening"), row("2026-11-27", "evening")])).toMatchObject({ date: "2026-11-27", slot: "evening" });
    const fake = setup({ rows: [row("2026-11-26", "evening"), row("2026-11-27", "morning"), row("2026-11-27", "evening")] });
    await expect(visit()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/e/2026-11-27/evening` });
    expect(fake.from).toHaveBeenCalledWith("editions");
    expect(fake.orders).toEqual([["date", false], ["slot", true]]);
  });
  it("HR3 redirects to archive for no rows, an error result or a thrown read", async () => {
    for (const options of [{ rows: [] }, { rows: [row("2026-11-27", "evening")], error: new Error("private database failure") }, { throws: true }]) {
      const fake = setup(options);
      await expect(visit()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/archive` });
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.from).toHaveBeenCalledWith("editions");
    }
  });
  it("HR4 rejects the newest invalid row without falling back to an older edition", async () => {
    for (const bad of [row("2026-11-27", "//evil.example"), row("2026-11-27/../../x", "evening"), row("https://evil.example", "evening"), row("2026-11-27", "morning?x=1")]) {
      const fake = setup({ rows: [bad, row("2026-01-01", "morning")] });
      await expect(visit()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/archive` });
      expect(fake.from).toHaveBeenCalledWith("editions");
    }
    const fake = setup({ rows: [row("//evil.example", "morning")] });
    await expect(visit()).rejects.toMatchObject({ location: `${TEST_APP_ORIGIN}/archive` });
    expect(fake.from).toHaveBeenCalledWith("editions");
  });
});
