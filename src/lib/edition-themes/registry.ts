import type { EditionThemeId, EditionThemeMeta, StyleMode } from "@/lib/edition-themes/types";
import { EDITION_THEME_IDS, LEGACY_GAZETTE_STYLE_MODE } from "@/lib/edition-themes/types";

const MS_PER_DAY = 86_400_000;

const THEME_META: Record<EditionThemeId, EditionThemeMeta> = {
  magazine: {
    id: "magazine",
    label: "Magazine",
    short: "Magazine",
    description: "Clean single-column layout with airy spacing",
  },
  broadsheet: {
    id: "broadsheet",
    label: "Broadsheet",
    short: "Broadsheet",
    description: "Classic multi-column morning paper with drop caps",
  },
  gazette: {
    id: "gazette",
    label: "Gazette",
    short: "Gazette",
    description: "Headline-first, high-contrast editorial",
  },
  ledger: {
    id: "ledger",
    label: "Ledger",
    short: "Ledger",
    description: "Compact financial daily on warm newsprint",
  },
};

export const EDITION_THEMES: EditionThemeMeta[] = EDITION_THEME_IDS.map((id) => THEME_META[id]);

const LEGACY_STYLE_TO_THEME: Record<string, EditionThemeId> = {
  original: "magazine",
  [LEGACY_GAZETTE_STYLE_MODE]: "gazette",
  a: "magazine",
  b: "gazette",
  magazine: "magazine",
  broadsheet: "broadsheet",
  gazette: "gazette",
  ledger: "ledger",
};

function dayNumberFromIsoDate(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

/** Rotates through the four themes by edition calendar date (stable for all slots that day). */
export function resolveAutoEditionTheme(editionDate: string): EditionThemeId {
  const day = dayNumberFromIsoDate(editionDate);
  if (day === null) return "magazine";
  const index = ((day % EDITION_THEME_IDS.length) + EDITION_THEME_IDS.length) % EDITION_THEME_IDS.length;
  return EDITION_THEME_IDS[index]!;
}

export function normalizeStyleModeToTheme(styleMode: string): EditionThemeId {
  const mapped = LEGACY_STYLE_TO_THEME[styleMode];
  if (mapped) return mapped;
  return "magazine";
}

/**
 * Resolves reader `style_mode` plus edition date to the theme id used on `.ed`.
 * `auto` rotates daily; named and legacy modes map to a fixed theme.
 */
export function resolveEditionTheme(styleMode: StyleMode | string, editionDate: string): EditionThemeId {
  if (styleMode === "auto") return resolveAutoEditionTheme(editionDate);
  return normalizeStyleModeToTheme(styleMode);
}

export function isStyleMode(value: string): value is StyleMode {
  return (
    value === "auto" ||
    value in LEGACY_STYLE_TO_THEME ||
    (EDITION_THEME_IDS as readonly string[]).includes(value)
  );
}