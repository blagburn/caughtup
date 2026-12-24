import type { ReaderConfig, ReaderSectionConfig } from "@/lib/reader-config/types";

export const DEFAULT_SECTIONS: ReaderSectionConfig[] = [
  { id: "front", label: "Front Page", enabled: true, xHandles: [], storyCap: 5 },
  { id: "ai", label: "AI & Tech", enabled: true, xHandles: [], storyCap: 4 },
  { id: "baseball", label: "Baseball", enabled: true, xHandles: [], storyCap: 4 },
  { id: "faith", label: "Faith", enabled: true, xHandles: [], storyCap: 4 },
  { id: "markets", label: "Markets", enabled: true, xHandles: [], storyCap: 4 },
  { id: "people", label: "Your People", enabled: true, xHandles: [], storyCap: 4 },
];

export const DEFAULT_READER_CONFIG: ReaderConfig = {
  sections: DEFAULT_SECTIONS,
  neverMissHandles: [],
  scheduleSlots: ["morning", "evening"],
  timezone: "America/Chicago",
  styleMode: "auto",
  readingTheme: "system",
  mutedTopics: [],
  editorsNote: "",
};