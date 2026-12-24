"use client";

import { EDITION_THEMES } from "@/lib/edition-themes/registry";
import type { StyleMode } from "@/lib/edition-themes/types";

const AUTO_OPTION = {
  value: "auto" as const,
  label: "Auto",
  description: "Rotate Magazine, Broadsheet, Gazette, and Ledger by day",
};

const OPTIONS: ReadonlyArray<{ value: StyleMode; label: string; description: string }> = [
  AUTO_OPTION,
  ...EDITION_THEMES.map((theme) => ({
    value: theme.id as StyleMode,
    label: theme.label,
    description: theme.description,
  })),
];

export function NewspaperThemePicker({
  value,
  onChange,
  className = "hub-rc-theme-grid",
}: {
  value: StyleMode;
  onChange: (mode: StyleMode) => void;
  className?: string;
}) {
  return (
    <div className={className} role="radiogroup" aria-label="Newspaper theme">
      {OPTIONS.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`hub-rc-theme-card${selected ? " hub-rc-theme-card--on" : ""}`}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
          >
            <span className="hub-rc-theme-card__label">{option.label}</span>
            <span className="hub-rc-theme-card__desc">{option.description}</span>
          </button>
        );
      })}
    </div>
  );
}