import type { SectionKey } from "@/lib/publish/validate";
import { SLOTS, type Slot } from "@/lib/editions";
import { STYLE_MODES, type StyleMode } from "@/lib/edition-themes/types";

export { STYLE_MODES, type StyleMode };

export const READING_THEMES = ["system", "light", "dark"] as const;
export type ReadingTheme = (typeof READING_THEMES)[number];

export const SCHEDULE_SLOTS = SLOTS;
export type ScheduleSlot = Slot;

export interface ReaderSectionConfig {
  id: SectionKey;
  label: string;
  enabled: boolean;
  xHandles: string[];
  storyCap: number;
}

export interface ReaderConfig {
  sections: ReaderSectionConfig[];
  neverMissHandles: string[];
  scheduleSlots: ScheduleSlot[];
  timezone: string;
  styleMode: StyleMode;
  readingTheme: ReadingTheme;
  /** Keywords/topics the runner should de-prioritize or skip. */
  mutedTopics: string[];
  /** Short voice/depth note passed to the edition runner prompt. */
  editorsNote: string;
}

export interface RunnerConfigPayload {
  schemaVersion: 1;
  timezone: string;
  scheduleSlots: ScheduleSlot[];
  styleMode: StyleMode;
  mutedTopics: string[];
  editorsNote: string;
  sections: Array<{
    key: SectionKey;
    title: string;
    enabled: boolean;
    xHandles: string[];
    storyCap: number;
  }>;
  neverMissHandles: string[];
}