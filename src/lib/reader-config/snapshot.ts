import type { ReaderConfig } from "@/lib/reader-config/types";

function handlesKey(handles: string[]): string {
  return [...handles].sort().join("\0");
}

/** Stable snapshot for dirty-state comparison (client editor). */
export function readerConfigSnapshot(config: ReaderConfig): string {
  const sections = config.sections
    .map(
      (section) =>
        `${section.id}:${section.enabled}:${section.storyCap}:${handlesKey(section.xHandles)}`,
    )
    .join("|");
  return [
    sections,
    handlesKey(config.neverMissHandles),
    config.scheduleSlots.join(","),
    config.timezone.trim(),
    config.styleMode,
    config.readingTheme,
    handlesKey(config.mutedTopics),
    config.editorsNote.trim(),
  ].join(";");
}

export function isReaderConfigDirty(initial: ReaderConfig, current: ReaderConfig): boolean {
  return readerConfigSnapshot(initial) !== readerConfigSnapshot(current);
}