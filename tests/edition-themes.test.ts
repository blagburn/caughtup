import { describe, expect, it } from "vitest";
import {
  isStyleMode,
  normalizeStyleModeToTheme,
  resolveAutoEditionTheme,
  resolveEditionTheme,
} from "@/lib/edition-themes/registry";
import { LEGACY_GAZETTE_STYLE_MODE } from "@/lib/edition-themes/types";

describe("edition theme registry", () => {
  it("rotates auto theme by calendar date", () => {
    expect(resolveAutoEditionTheme("2026-11-24")).toBe(resolveEditionTheme("auto", "2026-11-24"));
    expect(resolveAutoEditionTheme("2026-11-25")).not.toBe(resolveAutoEditionTheme("2026-11-24"));
  });

  it("maps legacy style modes for backward compatibility", () => {
    expect(normalizeStyleModeToTheme("original")).toBe("magazine");
    expect(normalizeStyleModeToTheme(LEGACY_GAZETTE_STYLE_MODE)).toBe("gazette");
    expect(normalizeStyleModeToTheme("a")).toBe("magazine");
    expect(normalizeStyleModeToTheme("b")).toBe("gazette");
  });

  it("accepts canonical theme ids as style modes", () => {
    for (const mode of ["magazine", "broadsheet", "gazette", "ledger", "auto", LEGACY_GAZETTE_STYLE_MODE, "a"] as const) {
      expect(isStyleMode(mode)).toBe(true);
    }
    expect(isStyleMode("not-a-theme")).toBe(false);
  });
});