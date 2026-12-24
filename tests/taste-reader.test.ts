import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { postgresMock, sqlMock } = vi.hoisted(() => ({
  postgresMock: vi.fn(),
  sqlMock: Object.assign(vi.fn<(strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>>().mockResolvedValue([]), {
    end: vi.fn(async () => undefined),
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("postgres", () => ({ default: postgresMock }));

import { getTasteReader, resetTasteReaderForTests } from "@/lib/db/taste-reader";

describe("taste reader SQL boundary", () => {
  beforeEach(() => {
    resetTasteReaderForTests();
    vi.clearAllMocks();
    postgresMock.mockReturnValue(sqlMock);
    vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", "postgres://reader@localhost/taste-test");
  });

  afterEach(() => {
    resetTasteReaderForTests();
    vi.unstubAllEnvs();
  });

  it("D01: reader SQL never selects user_id or wildcard columns", async () => {
    const reader = getTasteReader();
    expect(reader).not.toBeNull();
    await reader!.readRecentVotes(7);
    expect(sqlMock).toHaveBeenCalledTimes(1);
    const sql = sqlMock.mock.calls[0]![0].join("?");
    expect(sql).not.toMatch(/\buser_id\b/i);
    expect(sql).not.toMatch(/\bselect\s+\*/i);
    expect(sql).not.toMatch(/\bv\s*\.\s*\*/i);
  });

  it("D02: readRecentVotes(7) binds only 7 inside make_interval days", async () => {
    const reader = getTasteReader();
    expect(reader).not.toBeNull();
    await reader!.readRecentVotes(7);
    expect(sqlMock).toHaveBeenCalledTimes(1);
    const [strings, ...values] = sqlMock.mock.calls[0]!;
    expect(values).toEqual([7]);
    expect(strings.join("?")).toMatch(/make_interval\s*\(\s*days\s*=>\s*\?\s*\)/i);
  });

  it("D03: postgres client requires SSL and disables prepared statements", () => {
    expect(getTasteReader()).not.toBeNull();
    expect(postgresMock).toHaveBeenCalledTimes(1);
    expect(postgresMock.mock.calls[0]![1]).toMatchObject({ ssl: "require", prepare: false });
  });

  it.each([undefined, "", " ", "\t\n"])(
    "D04: absent or blank publisher DB URL (%j) returns null without postgres",
    (url) => {
      vi.stubEnv("CAUGHTUP_PUBLISHER_DB_URL", url);
      expect(getTasteReader()).toBeNull();
      expect(postgresMock).not.toHaveBeenCalled();
    },
  );
});
