import { compareSlots, type Slot } from "@/lib/editions";
import type { EditionStyle } from "@/lib/publish/style";
import type { SectionKey } from "@/lib/publish/validate";

/*
 * Storage seam for the publish route (spec C). The route only talks to an
 * EditionStore; production uses the least-privilege Postgres store in
 * src/lib/db/publisher.ts, tests use an in-memory fake.
 */

export interface StoryRowInput {
  section_key: SectionKey;
  story_key: string;
  position: number;
}

export interface StoredEdition {
  date: string;
  slot: Slot;
  style: EditionStyle;
  payload: Record<string, unknown>;
}

export interface InsertEditionInput {
  date: string;
  slot: Slot;
  style: EditionStyle;
  published_at: string;
  next_edition_at: string;
  reads_used: number;
  payload: Record<string, unknown>;
  stories: readonly StoryRowInput[];
}

export interface EditionStoreTx {
  findEdition(date: string, slot: Slot): Promise<StoredEdition | null>;
  /** Story keys from `storyKeys` that appear in any edition earlier than (date, slot). */
  findEarlierRepeatedKeys(
    date: string,
    slot: Slot,
    storyKeys: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /** Inserts the edition and its story rows unless (date, slot) already exists. */
  insertEditionIfAbsent(input: InsertEditionInput): Promise<{ inserted: boolean }>;
}

export interface EditionStore {
  withTransaction<T>(fn: (tx: EditionStoreTx) => Promise<T>): Promise<T>;
}

let override: EditionStore | null = null;

/** Test seam: route tests inject a fake store; null restores the real one. */
export function setEditionStoreForTests(store: EditionStore | null): void {
  override = store;
}

export function getEditionStoreOverride(): EditionStore | null {
  return override;
}

/** Strictly earlier: an earlier date, or an earlier slot on the same date. */
export function isEarlierEdition(
  a: { date: string; slot: Slot },
  b: { date: string; slot: Slot },
): boolean {
  return a.date < b.date || (a.date === b.date && compareSlots(a.slot, b.slot) < 0);
}

/**
 * JSON value equality with Postgres `jsonb = jsonb` semantics: object key
 * order is ignored, array order matters, primitives compare exactly.
 */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === null || b === null) return a === b;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => jsonEqual(item, b[index]));
  }

  if (typeof a === "object" || typeof b === "object") {
    if (typeof a !== "object" || typeof b !== "object") return false;
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    if (aKeys.length !== Object.keys(bObj).length) return false;
    return aKeys.every(
      (key) => Object.prototype.hasOwnProperty.call(bObj, key) && jsonEqual(aObj[key], bObj[key]),
    );
  }

  return a === b;
}
