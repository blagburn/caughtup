import { SLOTS, type Slot } from "@/lib/editions";
import { SECTION_KEYS, type SectionKey } from "@/lib/publish/validate";
import { isSectionKey } from "@/lib/taste/edition-story";
import { isStoryKey, VOTE_VALUES, type VoteValue } from "@/lib/taste/vote-input";

/*
 * Rows from the taste reader -> the GET /api/taste summary
 * (specs/taste-taps.md "GET /api/taste contract"). Pure and defensive: rows
 * are joined from stored JSON, so every field is checked and anything that
 * does not fit is dropped or nulled, never thrown on. Only whitelisted fields
 * are copied into the output, so extra row columns can never leak.
 */

export const DEFAULT_TASTE_WINDOW_DAYS = 30;
export const MIN_TASTE_WINDOW_DAYS = 1;
export const MAX_TASTE_WINDOW_DAYS = 90;
export const MAX_TASTE_HANDLES = 25;
export const MAX_TASTE_RECENT = 50;
export const MAX_HEADLINE_LENGTH = 140;
/** Same bounds as publish-time validation, enforced again here (defense in depth). */
export const MAX_KICKER_LENGTH = 40;
export const MAX_STORY_HANDLES = 3;

export interface TasteVoteRow {
  vote: string;
  section_key: string;
  story_key: string;
  updated_at: Date | string;
  date: string;
  slot: string;
  kicker: unknown;
  headline: unknown;
  sources: unknown;
}

export interface TasteCounts {
  more: number;
  less: number;
}

export interface TasteHandleSummary {
  handle: string;
  more: number;
  less: number;
}

export interface TasteRecentItem {
  votedAt: string;
  date: string;
  slot: Slot;
  section: SectionKey;
  storyKey: string;
  vote: VoteValue;
  kicker: string | null;
  headline: string | null;
  handles: string[];
}

export interface TasteSummary {
  schemaVersion: 1;
  windowDays: number;
  generatedAt: string;
  totals: TasteCounts;
  sections: Record<SectionKey, TasteCounts>;
  handles: TasteHandleSummary[];
  recent: TasteRecentItem[];
}

const HANDLE_PATTERN = /^@[A-Za-z0-9_]{1,15}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/*
 * Stored text reaches the routine, whose LLM reads it, so it is made one plain
 * line. Line breaks of every kind (CR, LF, VT, FF, NEL, U+2028/U+2029) become
 * spaces so words stay apart; every other C0 control, DEL, C1 control and the
 * bidi embedding/override (U+202A-202E) and isolate (U+2066-2069) controls are
 * stripped; then all whitespace runs collapse to one space.
 */
const LINE_BREAKS = /[\n\r\u000B\u000C\u0085\u2028\u2029]/g;
const DISALLOWED_TEXT_CONTROLS =
  /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

interface CleanVote {
  at: number;
  item: TasteRecentItem;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * One line of plain text: controls stripped, all whitespace runs one space,
 * trimmed, then capped at maxLength Unicode code points (never UTF-16 units,
 * so an emoji or other astral character is never split into a lone
 * surrogate), then trimmed again so the cut never leaves a trailing space.
 */
function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .replace(LINE_BREAKS, " ")
    .replace(DISALLOWED_TEXT_CONTROLS, "")
    .replace(/\s+/g, " ")
    .trim();
  const capped = Array.from(normalized).slice(0, maxLength).join("").trimEnd();
  return capped.length === 0 ? null : capped;
}

function toTime(value: unknown): number | null {
  if (!(value instanceof Date) && typeof value !== "string") return null;
  const time = (value instanceof Date ? value : new Date(value)).getTime();
  return Number.isNaN(time) ? null : time;
}

/** Distinct valid handles, in source order, at most MAX_STORY_HANDLES. */
function cleanHandles(sources: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  const handles: string[] = [];
  for (const source of sources) {
    if (handles.length >= MAX_STORY_HANDLES) break;
    if (!isRecord(source)) continue;
    const handle = source.handle;
    if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) continue;
    if (!handles.includes(handle)) handles.push(handle);
  }
  return handles;
}

function cleanRow(row: unknown): CleanVote | null {
  if (!isRecord(row)) return null;
  const { vote, section_key, story_key, date, slot } = row;

  if (!(VOTE_VALUES as readonly unknown[]).includes(vote)) return null;
  if (!isSectionKey(section_key)) return null;
  if (!isStoryKey(story_key)) return null;
  if (!(SLOTS as readonly unknown[]).includes(slot)) return null;
  if (typeof date !== "string" || !DATE_ONLY.test(date)) return null;
  const at = toTime(row.updated_at);
  if (at === null) return null;

  return {
    at,
    item: {
      votedAt: new Date(at).toISOString(),
      date,
      slot: slot as Slot,
      section: section_key,
      storyKey: story_key,
      vote: vote as VoteValue,
      kicker: cleanText(row.kicker, MAX_KICKER_LENGTH),
      headline: cleanText(row.headline, MAX_HEADLINE_LENGTH),
      handles: cleanHandles(row.sources),
    },
  };
}

function emptySections(): Record<SectionKey, TasteCounts> {
  const sections = {} as Record<SectionKey, TasteCounts>;
  for (const key of SECTION_KEYS) sections[key] = { more: 0, less: 0 };
  return sections;
}

export function buildTasteSummary(
  rows: readonly TasteVoteRow[],
  options: { windowDays: number; now?: Date },
): TasteSummary {
  // Same story key in several editions counts once: the latest vote wins.
  const latest = new Map<string, CleanVote>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const clean = cleanRow(row);
    if (clean === null) continue;
    const seen = latest.get(clean.item.storyKey);
    if (seen === undefined || clean.at > seen.at) latest.set(clean.item.storyKey, clean);
  }

  const votes = [...latest.values()].sort(
    (a, b) =>
      b.at - a.at ||
      (a.item.storyKey < b.item.storyKey ? -1 : a.item.storyKey > b.item.storyKey ? 1 : 0),
  );

  const totals: TasteCounts = { more: 0, less: 0 };
  const sections = emptySections();
  const handleCounts = new Map<string, TasteCounts>();

  for (const { item } of votes) {
    totals[item.vote] += 1;
    sections[item.section][item.vote] += 1;
    for (const handle of item.handles) {
      const counts = handleCounts.get(handle) ?? { more: 0, less: 0 };
      counts[item.vote] += 1;
      handleCounts.set(handle, counts);
    }
  }

  const handles = [...handleCounts.entries()]
    .map(([handle, counts]) => ({ handle, more: counts.more, less: counts.less }))
    .sort(
      (a, b) =>
        b.more + b.less - (a.more + a.less) ||
        (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0),
    )
    .slice(0, MAX_TASTE_HANDLES);

  return {
    schemaVersion: 1,
    windowDays: options.windowDays,
    generatedAt: (options.now ?? new Date()).toISOString(),
    totals,
    sections,
    handles,
    recent: votes.slice(0, MAX_TASTE_RECENT).map(({ item }) => item),
  };
}
