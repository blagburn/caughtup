import type { SupabaseClient } from "@supabase/supabase-js";
import { compareSlots, parseEditionParams, SLOTS, SLOT_RANK, type Slot } from "@/lib/editions";
import { isCalendarDate } from "@/lib/hub/format";
import type { ReaderConfig } from "@/lib/reader-config/types";

/*
 * Edition lookups for the hub (specs/hub-settings.md): newest edition,
 * previous/next of an edition, and the archive's month/date grouping.
 * Rows are read as the signed-in reader (RLS). Raw rows are kept as read;
 * every consumer checks date and slot with parseEditionParams, and the date
 * with isCalendarDate, before a row is put in a URL or shown.
 */

export const HUB_EDITIONS_LIMIT = 200;

export interface HubEditionRow {
  id: string;
  date: string;
  slot: string;
  style: string;
  payload: unknown;
}

export interface EditionRef {
  date: string;
  slot: string;
}

export interface ValidEditionRef extends EditionRef {
  slot: Slot;
}

export interface ValidEditionRow extends HubEditionRow {
  slot: Slot;
}

export interface ArchiveDate {
  date: string;
  morning: ValidEditionRow | null;
  midday: ValidEditionRow | null;
  evening: ValidEditionRow | null;
}

export interface ArchiveMonth {
  /** "YYYY-MM" */
  month: string;
  dates: ArchiveDate[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseHubRef(date: unknown, slot: unknown): { date: string; slot: Slot } | null {
  if (typeof date !== "string" || typeof slot !== "string") return null;
  const parsed = parseEditionParams(date, slot);
  return parsed && isCalendarDate(parsed.date) ? parsed : null;
}

/** The row with its slot narrowed, or null when its date or slot is unsafe in a URL or not a real date. */
export function validEditionRow<T extends EditionRef>(row: T): (T & { slot: Slot }) | null {
  const parsed = parseHubRef(row.date, row.slot);
  return parsed ? { ...row, date: parsed.date, slot: parsed.slot } : null;
}

/** `/e/<date>/<slot>` for a reference that passes parseEditionParams and is a real date, else null. */
export function editionHref(ref: EditionRef): string | null {
  const parsed = parseHubRef(ref.date, ref.slot);
  return parsed ? `/e/${parsed.date}/${parsed.slot}` : null;
}

/** Up to HUB_EDITIONS_LIMIT editions, newest first. A failed or thrown read is `error: true`. */
export async function readHubEditions(
  supabase: SupabaseClient,
): Promise<{ rows: HubEditionRow[]; error: boolean }> {
  try {
    const { data, error } = await supabase
      .from("editions")
      .select("id, date, slot, style, payload")
      .order("date", { ascending: false })
      .order("slot", { ascending: true })
      .limit(HUB_EDITIONS_LIMIT);
    if (error) return { rows: [], error: true };
    const rows = Array.isArray(data) ? (data.filter(isRecord) as unknown as HubEditionRow[]) : [];
    return { rows, error: false };
  } catch {
    return { rows: [], error: true };
  }
}

function compareText(a: unknown, b: unknown): number {
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Newest calendar date first; within a date, later slot first (evening, midday, morning). */
function newestFirst(a: HubEditionRow, b: HubEditionRow): number {
  const dateCmp = compareText(b.date, a.date);
  if (dateCmp !== 0) return dateCmp;
  const aSlot = validEditionRow(a);
  const bSlot = validEditionRow(b);
  if (!aSlot || !bSlot) return 0;
  return compareSlots(bSlot.slot, aSlot.slot);
}

/** The newest row, or null when there is none or the newest one fails parseEditionParams. */
export function getLatestEdition(rows: readonly HubEditionRow[]): ValidEditionRow | null {
  const newest = [...rows].sort(newestFirst)[0];
  return newest ? validEditionRow(newest) : null;
}

/** The newest edition's date and slot, read as the signed-in reader; null when none, invalid, or the read fails. */
export async function readLatestEditionRef(supabase: SupabaseClient): Promise<ValidEditionRef | null> {
  const { rows, error } = await readHubEditions(supabase);
  if (error) return null;
  const latest = getLatestEdition(rows);
  return latest ? { date: latest.date, slot: latest.slot } : null;
}

/** Chronological position: the date, then morning → midday → evening. */
function chronoKey(ref: { date: string; slot: Slot }): string {
  return `${ref.date}:${SLOT_RANK[ref.slot]}`;
}

/** Nearest earlier and later valid editions around `current`. */
export function getAdjacentEditions<T extends EditionRef>(
  rows: readonly T[],
  current: EditionRef,
): { previous: (T & { slot: Slot }) | null; next: (T & { slot: Slot }) | null } {
  const parsed = parseEditionParams(current.date, current.slot);
  if (!parsed) return { previous: null, next: null };
  const here = chronoKey(parsed);

  let previous: (T & { slot: Slot }) | null = null;
  let next: (T & { slot: Slot }) | null = null;
  for (const raw of rows) {
    const row = validEditionRow(raw);
    if (!row) continue;
    const key = chronoKey(row);
    if (key < here && (previous === null || key > chronoKey(previous))) previous = row;
    if (key > here && (next === null || key < chronoKey(next))) next = row;
  }
  return { previous, next };
}

export const ADJACENT_LOOKUP_LIMIT = 4;

type AdjacentSide = "previous" | "next";

/** PostgREST filter for editions strictly before or after `current` in date-then-slot order. */
export function adjacentFilter(current: { date: string; slot: Slot }, side: AdjacentSide): string {
  const { date, slot } = current;
  const rank = SLOT_RANK[slot];
  const parts: string[] = [];
  if (side === "previous") {
    parts.push(`date.lt.${date}`);
    for (let r = 0; r < rank; r++) {
      parts.push(`and(date.eq.${date},slot.eq.${SLOTS[r]})`);
    }
    return parts.join(",");
  }
  parts.push(`date.gt.${date}`);
  for (let r = rank + 1; r < SLOTS.length; r++) {
    parts.push(`and(date.eq.${date},slot.eq.${SLOTS[r]})`);
  }
  return parts.join(",");
}

type AdjacentLookup = { found: ValidEditionRef | null; failed: boolean };

async function readAdjacentSide(
  supabase: SupabaseClient,
  current: { date: string; slot: Slot },
  side: AdjacentSide,
): Promise<AdjacentLookup> {
  const seekLaterSlot = side === "previous";
  try {
    const { data, error } = await supabase
      .from("editions")
      .select("date, slot")
      .or(adjacentFilter(current, side))
      .order("date", { ascending: !seekLaterSlot })
      .order("slot", { ascending: seekLaterSlot })
      .limit(ADJACENT_LOOKUP_LIMIT);
    if (error || !Array.isArray(data)) return { found: null, failed: true };
    const rows = data.filter(isRecord) as unknown as EditionRef[];
    const found = getAdjacentEditions(rows, current)[side];
    return { found: found ? { date: found.date, slot: found.slot } : null, failed: false };
  } catch {
    return { found: null, failed: true };
  }
}

/**
 * Nearest earlier and later editions around `current`, each read directly as
 * the signed-in reader (RLS) by date then slot, morning before evening. A
 * failed or thrown read leaves that side null. `isNewest` is true only when
 * the later read succeeded and found no later edition, never after a failure.
 */
export async function readAdjacentEditions(
  supabase: SupabaseClient,
  current: EditionRef,
): Promise<{ previous: ValidEditionRef | null; next: ValidEditionRef | null; isNewest: boolean }> {
  const parsed = parseEditionParams(current.date, current.slot);
  if (!parsed) return { previous: null, next: null, isNewest: false };
  const [previous, next] = await Promise.all([
    readAdjacentSide(supabase, parsed, "previous"),
    readAdjacentSide(supabase, parsed, "next"),
  ]);
  return { previous: previous.found, next: next.found, isNewest: !next.failed && next.found === null };
}

function emptyArchiveDate(date: string): ArchiveDate {
  return { date, morning: null, midday: null, evening: null };
}

/** Valid rows grouped by month and date, newest first. Only dates with an edition appear. */
export function groupArchiveEditions(rows: readonly HubEditionRow[]): ArchiveMonth[] {
  const byDate = new Map<string, ArchiveDate>();
  for (const raw of rows) {
    const row = validEditionRow(raw);
    if (!row) continue;
    const entry = byDate.get(row.date) ?? emptyArchiveDate(row.date);
    if (entry[row.slot] === null) entry[row.slot] = row;
    byDate.set(row.date, entry);
  }

  const months: ArchiveMonth[] = [];
  for (const entry of [...byDate.values()].sort((a, b) => compareText(b.date, a.date))) {
    const month = entry.date.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.month === month) last.dates.push(entry);
    else months.push({ month, dates: [entry] });
  }
  return months;
}

/** The payload's `nextEditionAt`, when it is a string. */
export function payloadNextEditionAt(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const value = payload.nextEditionAt;
  return typeof value === "string" ? value : null;
}

export type ArchiveFilter = "all" | Slot;

/** `?slot=morning|midday|evening` exactly; any other value, an array or nothing is "all". */
export function normalizeArchiveFilter(value: unknown): ArchiveFilter {
  return value === "morning" || value === "midday" || value === "evening" ? value : "all";
}

function archiveHasMiddayEdition(rows: readonly HubEditionRow[]): boolean {
  return rows.some((raw) => validEditionRow(raw)?.slot === "midday");
}

/**
 * Edition columns for the archive grid: reader schedule slots in order, with midday
 * omitted unless it is enabled in config or at least one midday edition exists.
 */
export function archiveDisplaySlots(
  readerConfig: ReaderConfig,
  rows: readonly HubEditionRow[],
): Slot[] {
  const configSlots = new Set(readerConfig.scheduleSlots);
  const showMidday = configSlots.has("midday") || archiveHasMiddayEdition(rows);
  return SLOTS.filter((slot) => {
    if (slot === "midday") return showMidday;
    return configSlots.has(slot);
  });
}

/** Slots shown for the current filter; midday follows the same visibility rule when filter is "all". */
export function archiveVisibleSlots(
  filter: ArchiveFilter,
  readerConfig: ReaderConfig,
  rows: readonly HubEditionRow[],
): Slot[] {
  const base = archiveDisplaySlots(readerConfig, rows);
  if (filter === "all") return base;
  return base.includes(filter) ? [filter] : base;
}