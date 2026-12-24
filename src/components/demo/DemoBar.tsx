"use client";

import { useCallback } from "react";
import { DEMO_GITHUB_URL, DEMO_VERCEL_DEPLOY_URL } from "@/lib/demo/demo-edition";
import { DEMO_THEME_QUERY_KEY } from "@/lib/demo/theme-param";
import { EDITION_THEMES } from "@/lib/edition-themes/registry";
import type { EditionThemeId } from "@/lib/edition-themes/types";
import styles from "./demo-bar.module.css";

export function DemoBar({
  theme,
  onThemeChange,
}: {
  theme: EditionThemeId;
  onThemeChange: (id: EditionThemeId) => void;
}) {
  const pickTheme = useCallback(
    (id: EditionThemeId) => {
      onThemeChange(id);
      const url = new URL(window.location.href);
      url.searchParams.set(DEMO_THEME_QUERY_KEY, id);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    },
    [onThemeChange],
  );

  return (
    <div className={styles.bar} role="region" aria-label="Demo controls">
      <p className={styles.tagline}>
        Live demo edition · Self-hosted, official X API, BYOK, MIT
      </p>
      <div className={styles.row}>
        <div className={styles.themes} role="group" aria-label="Newspaper theme">
          {EDITION_THEMES.map((meta) => (
            <button
              key={meta.id}
              type="button"
              className={theme === meta.id ? styles.pillActive : styles.pill}
              aria-pressed={theme === meta.id}
              onClick={() => {
                pickTheme(meta.id);
              }}
            >
              {meta.label}
            </button>
          ))}
        </div>
        <div className={styles.links}>
          <a href={DEMO_GITHUB_URL} className={styles.link}>
            View on GitHub
          </a>
          <a href={DEMO_VERCEL_DEPLOY_URL} className={styles.link}>
            Deploy with Vercel
          </a>
        </div>
      </div>
    </div>
  );
}