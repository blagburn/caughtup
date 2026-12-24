import { describe, expect, it } from "vitest";
import {
  editionHref,
  getAdjacentEditions,
  getLatestEdition,
  groupArchiveEditions,
  type HubEditionRow,
} from "@/lib/hub/editions";
import { formatLongDate, formatMonth, formatShortDate, isCalendarDate } from "@/lib/hub/format";
import { readSettingsData } from "@/lib/hub/settings-data";
import { buildValidEdition, buildValidStory } from "./publish-fixtures";

const INVALID_DATES = ["2026-02-30", "2025-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-11-00", "0001-01-01", "0999-12-31", "2026-1-01", " 2026-11-27"];
const VALID_DATES = ["2026-11-27", "2024-02-29", "1000-01-01", "9999-12-31"];

function row(date: string, slot: string): HubEditionRow {
  return { id: `${date}-${slot}`, date, slot, style: "B", payload: {} };
}

describe("hub date helpers", () => {
  it("FD1 accepts only real calendar dates from year 1000 to 9999 and skips invalid rows instead of shifting them", async () => {
    for (const date of VALID_DATES) expect(isCalendarDate(date), date).toBe(true);
    for (const date of INVALID_DATES) expect(isCalendarDate(date), date).toBe(false);
    expect(isCalendarDate(undefined)).toBe(false);

    expect(formatShortDate("2026-11-27")).toBe("Fri, Nov 27");
    expect(formatShortDate("2024-02-29")).toBe("Thu, Feb 29");
    expect(formatShortDate("2026-02-30")).toBe("2026-02-30");
    expect(formatShortDate("2026-02-30")).not.toContain("Mar");
    expect(formatLongDate("2026-04-31")).toBe("2026-04-31");
    expect(formatMonth("2026-11")).toBe("November 2026");
    expect(formatMonth("0001-01")).toBe("0001-01");
    expect(formatMonth("0001-01")).not.toContain("1901");
    expect(formatMonth("2026-13")).toBe("2026-13");

    for (const date of INVALID_DATES) expect(editionHref({ date, slot: "morning" }), date).toBeNull();
    expect(editionHref({ date: "2026-11-27", slot: "morning" })).toBe("/e/2026-11-27/morning");

    const rows = [row("2026-11-27", "morning"), row("2026-02-30", "evening"), row("0001-01-01", "morning"), row("2026-02-28", "evening")];
    const archive = groupArchiveEditions(rows);
    expect(archive.map((month) => month.month)).toEqual(["2026-11", "2026-02"]);
    expect(archive.flatMap((month) => month.dates.map((entry) => entry.date))).toEqual(["2026-11-27", "2026-02-28"]);

    expect(getLatestEdition([row("9999-02-30", "evening"), row("2026-11-27", "morning")])).toBeNull();
    const around = getAdjacentEditions(rows, { date: "2026-03-01", slot: "morning" });
    expect(around.previous).toMatchObject({ date: "2026-02-28", slot: "evening" });
    expect(around.next).toMatchObject({ date: "2026-11-27", slot: "morning" });

    const now = new Date("2026-11-28T12:00:00Z");
    const vote = (id: string, date: string) => ({
      id, section_key: "front", story_key: "front-lead", vote: "more", updated_at: "2026-11-27T15:00:00Z",
      editions: { date, slot: "morning", payload: buildValidEdition({ date, slot: "morning", sections: [{ key: "front", title: "Front Page", stories: [buildValidStory("front-lead")] }] }) },
    });
    const builder = {
      select: () => builder, eq: () => builder, gte: () => builder, order: () => builder, limit: () => builder,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [vote("good", "2026-11-27"), vote("bad", "2026-02-30")], error: null }).then(resolve),
    };
    const data = await readSettingsData({ from: () => builder } as never, "reader-id", now);
    expect(data.summary.totals).toEqual({ more: 1, less: 0 });
    expect(data.recent.map((item) => item.id)).toEqual(["good"]);
    expect(data.recent.map((item) => item.date)).toEqual(["2026-11-27"]);
  });
});
