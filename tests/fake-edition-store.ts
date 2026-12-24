import type { Slot } from "@/lib/editions";
import {
  isEarlierEdition,
  type EditionStore,
  type EditionStoreTx,
  type InsertEditionInput,
  type StoredEdition,
  type StoryRowInput,
} from "@/lib/publish/store";
import type { EditionStyle } from "@/lib/publish/style";

export interface FakeEditionStoreRecord {
  date: string;
  slot: Slot;
  style: EditionStyle;
  payload: Record<string, unknown>;
  published_at: string;
  next_edition_at: string;
  reads_used: number;
  stories: StoryRowInput[];
}

export class FakeEditionStore implements EditionStore {
  public readonly editions = new Map<string, FakeEditionStoreRecord>();
  public insertCalls: InsertEditionInput[] = [];
  public findCalls = 0;

  private keyFor(date: string, slot: Slot): string {
    return `${date}:${slot}`;
  }

  public async withTransaction<T>(
    fn: (tx: EditionStoreTx) => Promise<T>,
  ): Promise<T> {
    return fn({
      findEdition: async (date: string, slot: Slot): Promise<StoredEdition | null> => {
        this.findCalls += 1;
        const found = this.editions.get(this.keyFor(date, slot));
        if (!found) return null;
        return {
          date: found.date,
          slot: found.slot,
          style: found.style,
          payload: structuredClone(found.payload),
        };
      },
      findEarlierRepeatedKeys: async (
        date: string,
        slot: Slot,
        storyKeys: readonly string[],
      ): Promise<ReadonlySet<string>> => {
        const wanted = new Set(storyKeys);
        const repeated = new Set<string>();
        for (const rec of this.editions.values()) {
          if (isEarlierEdition({ date: rec.date, slot: rec.slot }, { date, slot })) {
            for (const row of rec.stories) {
              if (wanted.has(row.story_key)) {
                repeated.add(row.story_key);
              }
            }
          }
        }
        return repeated;
      },
      insertEditionIfAbsent: async (
        input: InsertEditionInput,
      ): Promise<{ inserted: boolean }> => {
        this.insertCalls.push(structuredClone(input) as InsertEditionInput);
        const k = this.keyFor(input.date, input.slot);
        if (this.editions.has(k)) {
          return { inserted: false };
        }
        this.editions.set(k, {
          date: input.date,
          slot: input.slot,
          style: input.style,
          published_at: input.published_at,
          next_edition_at: input.next_edition_at,
          reads_used: input.reads_used,
          payload: structuredClone(input.payload),
          stories: input.stories.map((s: StoryRowInput) => ({ ...s })),
        });
        return { inserted: true };
      },
    });
  }
}
