import type { SectionKey } from "@/lib/publish/validate";
import type { ReaderConfig } from "@/lib/reader-config/types";
import { STARTER_HANDLE_EXAMPLES, STARTER_NEVER_MISS } from "@/lib/reader-config/handles";

/** Merge starter handles into a config copy (for onboarding demo fills). */
export function applyStarterExamples(config: ReaderConfig): ReaderConfig {
  const bySection = new Map<SectionKey, string[]>(
    STARTER_HANDLE_EXAMPLES.map((row) => [row.sectionId as SectionKey, [...row.handles]]),
  );
  return {
    ...config,
    sections: config.sections.map((section) => ({
      ...section,
      xHandles: bySection.get(section.id) ?? section.xHandles,
    })),
    neverMissHandles: [...STARTER_NEVER_MISS],
  };
}