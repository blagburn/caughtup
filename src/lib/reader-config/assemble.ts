import { linesFromText } from "@/lib/reader-config/text";
import type { ReaderConfig } from "@/lib/reader-config/types";

export function assembleReaderConfig(
  config: ReaderConfig,
  neverMissText: string,
  mutedTopicsText: string,
): ReaderConfig {
  return {
    ...config,
    neverMissHandles: linesFromText(neverMissText),
    mutedTopics: linesFromText(mutedTopicsText),
  };
}