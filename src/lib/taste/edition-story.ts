import { SECTION_KEYS, type SectionKey } from "@/lib/publish/validate";

/*
 * Finds which section of a stored edition payload holds a story key
 * (specs/taste-taps.md step 5). Pure and defensive: the payload is read back
 * as `unknown`, so anything malformed simply means "not found".
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSectionKey(value: unknown): value is SectionKey {
  return typeof value === "string" && (SECTION_KEYS as readonly string[]).includes(value);
}

export function findStorySection(payload: unknown, storyKey: string): SectionKey | null {
  if (!isRecord(payload) || !Array.isArray(payload.sections)) return null;

  for (const section of payload.sections) {
    if (!isRecord(section) || !Array.isArray(section.stories)) continue;
    const found = section.stories.some(
      (story) => isRecord(story) && story.key === storyKey,
    );
    if (found) return isSectionKey(section.key) ? section.key : null;
  }
  return null;
}
