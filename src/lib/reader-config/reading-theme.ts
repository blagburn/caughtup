import type { ReadingTheme } from "@/lib/reader-config/types";

export const READING_THEME_STORAGE_KEY = "caughtup-reading-theme";

export function applyReadingTheme(theme: ReadingTheme): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.readingTheme = theme;
  try {
    localStorage.setItem(READING_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore quota / private mode
  }
}

export function isReadingTheme(value: unknown): value is ReadingTheme {
  return value === "system" || value === "light" || value === "dark";
}