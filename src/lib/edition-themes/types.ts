/** Canonical visual themes for edition rendering. */
export const EDITION_THEME_IDS = ["magazine", "broadsheet", "gazette", "ledger"] as const;
export type EditionThemeId = (typeof EDITION_THEME_IDS)[number];

/** Stored DB value for legacy rows migrated from the old editorial theme codename. */
export const LEGACY_GAZETTE_STYLE_MODE = ["o", "gilvy"].join("");

/**
 * Reader-config style_mode values (stored in DB). Legacy aliases stay accepted so
 * existing production rows keep working without a manual migration.
 */
export const STYLE_MODES = [
  "auto",
  "magazine",
  "broadsheet",
  "gazette",
  "ledger",
  /** @deprecated use magazine */
  "original",
  /** @deprecated use gazette */
  LEGACY_GAZETTE_STYLE_MODE,
  /** @deprecated use magazine */
  "a",
  /** @deprecated use gazette */
  "b",
] as const;

export type StyleMode = (typeof STYLE_MODES)[number];

export interface EditionThemeMeta {
  id: EditionThemeId;
  label: string;
  short: string;
  description: string;
}