import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import { parseReaderConfigInput } from "@/lib/reader-config/validate";
import type { ReaderConfig } from "@/lib/reader-config/types";

export interface ReaderConfigRow {
  id: string;
  sections: unknown;
  never_miss_handles: string[];
  schedule_slots: string[];
  timezone: string;
  style_mode: string;
  reading_theme: string;
  muted_topics?: string[] | null;
  editors_note?: string | null;
}

export function readerConfigFromRow(row: ReaderConfigRow): ReaderConfig | null {
  const parsed = parseReaderConfigInput({
    sections: row.sections,
    neverMissHandles: row.never_miss_handles,
    scheduleSlots: row.schedule_slots,
    timezone: row.timezone,
    styleMode: row.style_mode,
    readingTheme: row.reading_theme,
    mutedTopics: row.muted_topics ?? [],
    editorsNote: row.editors_note ?? "",
  });
  return parsed.ok ? parsed.value : null;
}

export function readerConfigToRow(config: ReaderConfig): Omit<ReaderConfigRow, "id"> {
  return {
    sections: config.sections.map((section) => ({
      id: section.id,
      label: section.label,
      enabled: section.enabled,
      xHandles: section.xHandles,
      storyCap: section.storyCap,
    })),
    never_miss_handles: config.neverMissHandles,
    schedule_slots: config.scheduleSlots,
    timezone: config.timezone,
    style_mode: config.styleMode,
    reading_theme: config.readingTheme,
    muted_topics: config.mutedTopics,
    editors_note: config.editorsNote,
  };
}

export function fallbackReaderConfig(): ReaderConfig {
  return {
    sections: DEFAULT_READER_CONFIG.sections.map((section) => ({ ...section, xHandles: [...section.xHandles] })),
    neverMissHandles: [...DEFAULT_READER_CONFIG.neverMissHandles],
    scheduleSlots: [...DEFAULT_READER_CONFIG.scheduleSlots],
    timezone: DEFAULT_READER_CONFIG.timezone,
    styleMode: DEFAULT_READER_CONFIG.styleMode,
    readingTheme: DEFAULT_READER_CONFIG.readingTheme,
    mutedTopics: [...DEFAULT_READER_CONFIG.mutedTopics],
    editorsNote: DEFAULT_READER_CONFIG.editorsNote,
  };
}