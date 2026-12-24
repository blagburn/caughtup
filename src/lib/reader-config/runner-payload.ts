import type { ReaderConfig, RunnerConfigPayload } from "@/lib/reader-config/types";

export function toRunnerConfigPayload(config: ReaderConfig): RunnerConfigPayload {
  return {
    schemaVersion: 1,
    timezone: config.timezone,
    scheduleSlots: [...config.scheduleSlots],
    styleMode: config.styleMode,
    mutedTopics: [...config.mutedTopics],
    editorsNote: config.editorsNote,
    neverMissHandles: [...config.neverMissHandles],
    sections: config.sections.map((section) => ({
      key: section.id,
      title: section.label,
      enabled: section.enabled,
      xHandles: [...section.xHandles],
      storyCap: section.storyCap,
    })),
  };
}