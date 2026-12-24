/** Edition route params and payload helpers for the placeholder renders. */

export const SLOTS = ["morning", "midday", "evening"] as const;
export type Slot = (typeof SLOTS)[number];

export const SLOT_RANK: Record<Slot, number> = {
  morning: 0,
  midday: 1,
  evening: 2,
};

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;

export function compareSlots(a: Slot, b: Slot): number {
  return SLOT_RANK[a] - SLOT_RANK[b];
}

export function parseEditionParams(
  date: string,
  slot: string,
): { date: string; slot: Slot } | null {
  if (!DATE_PARAM.test(date)) return null;
  if (!(SLOTS as readonly string[]).includes(slot)) return null;
  return { date, slot: slot as Slot };
}

export interface PlaceholderSection {
  title: string;
  headlines: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * Pulls section titles and story headlines out of an edition payload. The
 * payload format is finalized in slice 2, so this reads defensively and
 * ignores anything it does not recognize.
 */
export function placeholderSections(payload: unknown): PlaceholderSection[] {
  if (!isRecord(payload) || !Array.isArray(payload.sections)) return [];

  const sections: PlaceholderSection[] = [];
  for (const section of payload.sections) {
    if (!isRecord(section)) continue;
    const title = asText(section.title) ?? asText(section.key);
    if (!title) continue;

    const stories = Array.isArray(section.stories) ? section.stories : [];
    const headlines = stories
      .map((story) => (isRecord(story) ? asText(story.headline) : null))
      .filter((headline): headline is string => headline !== null);

    sections.push({ title, headlines });
  }
  return sections;
}

export const UNTITLED_EDITION = "Untitled edition";

/** The first story headline of the first section, or "Untitled edition". */
export function editionTitle(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.sections)) return UNTITLED_EDITION;
  const firstSection: unknown = payload.sections[0];
  if (!isRecord(firstSection) || !Array.isArray(firstSection.stories)) {
    return UNTITLED_EDITION;
  }
  const firstStory: unknown = firstSection.stories[0];
  const headline = isRecord(firstStory) ? asText(firstStory.headline) : null;
  return headline ?? UNTITLED_EDITION;
}