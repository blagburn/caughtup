import type { EditionThemeId } from "@/lib/edition-themes/types";
import { EDITION_THEME_IDS } from "@/lib/edition-themes/types";

export const DEMO_THEME_QUERY_KEY = "theme";

export function parseDemoThemeParam(raw: string | string[] | undefined): EditionThemeId {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value && (EDITION_THEME_IDS as readonly string[]).includes(value)) {
    return value as EditionThemeId;
  }
  return "magazine";
}