import type { ReaderConfig } from "@/lib/reader-config/types";

/** True when at least one section or never-miss list has an X handle configured. */
export function readerHasConfiguredHandles(config: ReaderConfig): boolean {
  if (config.neverMissHandles.length > 0) return true;
  return config.sections.some((section) => section.xHandles.length > 0);
}

/** Starter handles for self-hosters exploring the UI (generic, no real accounts). */
export const STARTER_HANDLE_EXAMPLES: ReadonlyArray<{ sectionId: string; handles: string[] }> = [
  { sectionId: "front", handles: ["@daily_brief", "@world_notes"] },
  { sectionId: "ai", handles: ["@build_log", "@model_watch"] },
  { sectionId: "baseball", handles: ["@box_scores"] },
  { sectionId: "faith", handles: ["@quiet_hour"] },
  { sectionId: "markets", handles: ["@opening_bell"] },
  { sectionId: "people", handles: ["@friends_feed"] },
];

export const STARTER_NEVER_MISS = ["@must_read"];