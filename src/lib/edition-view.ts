/**
 * Turns a stored edition payload into a defensive view model for edition themes.
 *
 * The payload was validated on publish, but rows are read back as `unknown`,
 * so this reads defensively: it never throws, skips sections and stories it
 * cannot use, and nulls fields that are missing or not strings.
 */

import { isAllowedPhotoUrl } from "@/lib/photo-url";

export interface SourceView {
  href: string;
  label: string;
}

export interface PhotoView {
  url: string;
  caption: string | null;
  sourceUrl: string | null;
}

export interface StoryView {
  key: string;
  /** True when `key` is the story's own payload key (taps only show then). */
  hasPayloadKey: boolean;
  kicker: string | null;
  headline: string;
  summary: string | null;
  why: string | null;
  newSince: string | null;
  photo: PhotoView | null;
  sources: SourceView[];
}

export interface SectionView {
  key: string;
  anchor: string;
  title: string;
  stories: StoryView[];
}

export interface EditionView {
  /** "Tuesday, November 24, 2026" */
  dateLong: string | null;
  /** "Tue, Nov 24" */
  dateShort: string | null;
  slotLabel: "Morning" | "Midday" | "Evening" | null;
  /** "6:30 PM CT" */
  nextEditionTime: string | null;
  /** The `front` section, when it has stories. */
  front: SectionView | null;
  /** Every other section that has stories, in payload order. */
  sections: SectionView[];
}

export interface EditionFallback {
  date?: string;
  slot?: string;
}

const TIME_ZONE = "America/Chicago";
const FRONT_KEY = "front";
const FRONT_LABEL = "Front page";

const SECTION_TITLES: Record<string, string> = {
  front: FRONT_LABEL,
  ai: "AI & Tech",
  baseball: "Baseball",
  faith: "Faith",
  markets: "Markets",
  people: "Your people",
};

// Same patterns the publish schema enforces.
const X_STATUS_URL = /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d+$/;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const STORY_KEY = /^[a-z0-9-]{1,64}$/;

const dateLongFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

const dateShortFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** ICU puts narrow / no-break spaces in dates and times; use plain spaces. */
function plainSpaces(value: string): string {
  return value.replace(/[  ]/g, " ");
}

/** A calendar date ("2026-11-24", already a Chicago date) as a Date at noon UTC. */
function parseEditionDate(value: unknown): Date | null {
  const raw = text(value);
  const match = raw ? DATE_ONLY.exec(raw) : null;
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  // Reject dates that roll over, like 2026-02-30.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

function formatNextEditionTime(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return `${plainSpaces(timeFormat.format(date))} CT`;
}

function slotLabel(value: unknown): EditionView["slotLabel"] {
  if (value === "morning") return "Morning";
  if (value === "midday") return "Midday";
  if (value === "evening") return "Evening";
  return null;
}

function toAnchor(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

function toSources(value: unknown): SourceView[] {
  if (!Array.isArray(value)) return [];
  const sources: SourceView[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const href = text(item.href);
    if (!href || !X_STATUS_URL.test(href)) continue;
    const label = [text(item.handle), text(item.title)].filter(Boolean).join(" · ");
    sources.push({ href, label: label || "View post on X" });
  }
  return sources;
}

function toPhoto(value: unknown): PhotoView | null {
  if (!isRecord(value)) return null;
  const { url } = value;
  if (typeof url !== "string" || !isAllowedPhotoUrl(url)) return null;
  const sourceUrl = text(value.sourceUrl);
  return {
    url,
    caption: text(value.caption),
    sourceUrl: sourceUrl && X_STATUS_URL.test(sourceUrl) ? sourceUrl : null,
  };
}

function toStory(
  value: unknown,
  index: number,
  sectionAnchor: string,
  isFront: boolean,
): StoryView | null {
  if (!isRecord(value)) return null;
  const headline = text(value.headline);
  if (!headline) return null;

  const kicker = text(value.kicker);
  const payloadKey =
    typeof value.key === "string" && STORY_KEY.test(value.key) ? value.key : null;
  return {
    key: payloadKey ?? `${sectionAnchor}-${index}`,
    hasPayloadKey: payloadKey !== null,
    kicker: isFront ? (kicker ? `${FRONT_LABEL} · ${kicker}` : FRONT_LABEL) : kicker,
    headline,
    summary: text(value.summary),
    why: text(value.why),
    newSince: text(value.newSince),
    photo: toPhoto(value.photo),
    sources: toSources(value.sources),
  };
}

export function toEditionView(payload: unknown, fallback: EditionFallback = {}): EditionView {
  const record = isRecord(payload) ? payload : {};

  const date = parseEditionDate(record.date) ?? parseEditionDate(fallback.date);
  const view: EditionView = {
    dateLong: date ? plainSpaces(dateLongFormat.format(date)) : null,
    dateShort: date ? plainSpaces(dateShortFormat.format(date)) : null,
    slotLabel: slotLabel(record.slot) ?? slotLabel(fallback.slot),
    nextEditionTime: formatNextEditionTime(record.nextEditionAt),
    front: null,
    sections: [],
  };

  if (!Array.isArray(record.sections)) return view;

  const usedAnchors = new Set<string>();
  for (const section of record.sections) {
    if (!isRecord(section)) continue;
    const key = text(section.key);
    const title = text(section.title) ?? (key ? (SECTION_TITLES[key] ?? key) : null);
    if (!title) continue;

    const isFront = key === FRONT_KEY && view.front === null;

    let anchor = toAnchor(key ?? title);
    for (let n = 2; usedAnchors.has(anchor); n += 1) anchor = `${toAnchor(key ?? title)}-${n}`;

    const rawStories = Array.isArray(section.stories) ? section.stories : [];
    const stories: StoryView[] = [];
    rawStories.forEach((story, index) => {
      const storyView = toStory(story, index, anchor, isFront);
      if (storyView) stories.push(storyView);
    });
    if (stories.length === 0) continue;

    usedAnchors.add(anchor);
    const sectionView: SectionView = { key: key ?? anchor, anchor, title, stories };
    if (isFront) view.front = sectionView;
    else view.sections.push(sectionView);
  }

  return view;
}
