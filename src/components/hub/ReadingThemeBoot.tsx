"use client";

import { useEffect } from "react";
import type { ReadingTheme } from "@/lib/reader-config/types";

export function ReadingThemeBoot({ theme }: { theme: ReadingTheme }) {
  useEffect(() => {
    let resolved = theme;
    try {
      const stored = localStorage.getItem("caughtup-reading-theme");
      if (stored === "system" || stored === "light" || stored === "dark") {
        resolved = stored;
      }
    } catch {
      // ignore
    }
    document.documentElement.dataset.readingTheme = resolved;
  }, [theme]);

  return null;
}