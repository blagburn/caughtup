import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const { postgresMock } = vi.hoisted(() => ({
  postgresMock: vi.fn(() => {
    const sqlFn = Object.assign(vi.fn(async () => []), {
      begin: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(vi.fn(async () => []))),
      end: vi.fn(async () => undefined),
    });
    return sqlFn;
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("postgres", () => ({ default: postgresMock }));

import {
  getPublisherStore,
  resetPublisherStoreForTests,
} from "@/lib/db/publisher";
import { isEarlierEdition, jsonEqual } from "@/lib/publish/store";
import { assignEditionStyle } from "@/lib/publish/style";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLISHER_PATH = path.join(REPO_ROOT, "src", "lib", "db", "publisher.ts");

describe("assignEditionStyle (spec A.7, AT-11)", () => {
  // Gate M43: the result must not depend on the host time zone. Node re-reads
  // process.env.TZ on assignment, so a local-time implementation fails here on
  // any host (UTC+14 and UTC-6 both shift local midnight off the UTC day).
  // [zone, getTimezoneOffset() in minutes on 2026-01-15]
  const TIME_ZONES: ReadonlyArray<[string, number]> = [
    ["UTC", 0],
    ["Pacific/Kiritimati", -840],
    ["America/Chicago", 360],
    ["Pacific/Pago_Pago", 660],
  ];
  const originalTz = process.env.TZ;

  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it.each(TIME_ZONES)(
    "matches every worked calendar example in AT-11 and alternates on consecutive days (TZ=%s)",
    (tz, offsetMinutes) => {
      process.env.TZ = tz;
      expect(new Date(Date.UTC(2026, 0, 15)).getTimezoneOffset()).toBe(offsetMinutes);

      expect(assignEditionStyle("1970-01-01")).toBe("A");
      expect(assignEditionStyle("1970-01-02")).toBe("B");
      expect(assignEditionStyle("2026-11-20")).toBe("B");
      expect(assignEditionStyle("2026-11-21")).toBe("A");
      expect(assignEditionStyle("2027-01-01")).toBe("B");
      expect(assignEditionStyle("2028-02-28")).toBe("A");
      expect(assignEditionStyle("2028-02-29")).toBe("B");
      expect(assignEditionStyle("2028-03-01")).toBe("A");
    },
  );
});

describe("isEarlierEdition & jsonEqual (spec A.8, AT-13, AT-15)", () => {
  it("orders editions strictly by date ascending, then morning before evening", () => {
    expect(
      isEarlierEdition(
        { date: "2026-11-19", slot: "evening" },
        { date: "2026-11-20", slot: "morning" },
      ),
    ).toBe(true);
    expect(
      isEarlierEdition(
        { date: "2026-11-20", slot: "morning" },
        { date: "2026-11-20", slot: "evening" },
      ),
    ).toBe(true);
    expect(
      isEarlierEdition(
        { date: "2026-11-20", slot: "evening" },
        { date: "2026-11-20", slot: "morning" },
      ),
    ).toBe(false);
    expect(
      isEarlierEdition(
        { date: "2026-11-20", slot: "morning" },
        { date: "2026-11-20", slot: "morning" },
      ),
    ).toBe(false);
    expect(
      isEarlierEdition(
        { date: "2026-11-21", slot: "morning" },
        { date: "2026-11-20", slot: "evening" },
      ),
    ).toBe(false);
  });

  it("compares JSON objects independent of key order while preserving array order and primitive types", () => {
    expect(
      jsonEqual(
        { b: 2, a: { y: [1, 2], x: "ok" } },
        { a: { x: "ok", y: [1, 2] }, b: 2 },
      ),
    ).toBe(true);
    expect(jsonEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: "1" })).toBe(false);
    expect(jsonEqual(null, {})).toBe(false);
  });
});

describe("src/lib/db/publisher.ts (spec C)", () => {
  afterEach(() => {
    resetPublisherStoreForTests();
    postgresMock.mockClear();
    vi.unstubAllEnvs();
  });

  it("imports 'server-only' and lazily configures postgres with prepare:false, ssl:'require', max:1", () => {
    const source = readFileSync(PUBLISHER_PATH, "utf8");
    expect(source).toMatch(/import\s+["']server-only["']/);

    // Returns null when CAUGHTUP_PUBLISHER_DB_URL is unset or blank
    vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", "");
    expect(getPublisherStore()).toBeNull();
    expect(postgresMock).not.toHaveBeenCalled();

    // Lazily initializes postgres with transaction-pooler-safe options
    const fakeUrl = `${"post"}${"gres"}://role-only@pooler.invalid:6543/caughtup`;
    vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", fakeUrl);

    const store = getPublisherStore();
    expect(store).not.toBeNull();
    expect(postgresMock).toHaveBeenCalledTimes(1);

    const calls = postgresMock.mock.calls as unknown[][];
    const [calledUrl, calledOpts] = calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(calledUrl).toBe(fakeUrl);
    expect(calledOpts).toMatchObject({
      prepare: false,
      ssl: "require",
      max: 1,
    });
  });
});
