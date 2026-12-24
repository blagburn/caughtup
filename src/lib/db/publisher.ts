import "server-only";
import postgres, { type Sql, type TransactionSql } from "postgres";
import type { Slot } from "@/lib/editions";
import type {
  EditionStore,
  EditionStoreTx,
  InsertEditionInput,
  StoredEdition,
} from "@/lib/publish/store";
import type { EditionStyle } from "@/lib/publish/style";

/*
 * Postgres-backed EditionStore for POST /api/editions (spec C).
 *
 * Connects as the dedicated least-privilege `caughtup_publisher` role
 * (SELECT + INSERT on editions/stories only) through the Supabase transaction
 * pooler, using CAUGHTUP_PUBLISHER_DB_URL. No service-role key anywhere.
 * The connection string is never logged; notices are dropped.
 */

let client: Sql | null = null;

function publisherSql(url: string): Sql {
  if (client === null) {
    client = postgres(url, {
      prepare: false, // transaction pooler: no named prepared statements
      ssl: "require",
      max: 1,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: false,
      debug: false,
    });
  }
  return client;
}

function storeTx(tx: TransactionSql): EditionStoreTx {
  return {
    async findEdition(date: string, slot: Slot): Promise<StoredEdition | null> {
      const rows = await tx<{ style: EditionStyle; payload: Record<string, unknown> }[]>`
        select style, payload
        from public.editions
        where date = ${date}::date and slot = ${slot}
        limit 1
      `;
      const row = rows[0];
      return row ? { date, slot, style: row.style, payload: row.payload } : null;
    },

    async findEarlierRepeatedKeys(
      date: string,
      slot: Slot,
      storyKeys: readonly string[],
    ): Promise<ReadonlySet<string>> {
      if (storyKeys.length === 0) return new Set();
      const rows = await tx<{ story_key: string }[]>`
        select distinct s.story_key
        from public.stories s
        join public.editions e on e.id = s.edition_id
        where s.story_key = any(${[...storyKeys]}::text[])
          and (
            e.date < ${date}::date
            or (
              e.date = ${date}::date
              and (
                (e.slot = 'morning' and ${slot}::text in ('midday', 'evening'))
                or (e.slot = 'midday' and ${slot}::text = 'evening')
              )
            )
          )
      `;
      return new Set(rows.map((row) => row.story_key));
    },

    async insertEditionIfAbsent(input: InsertEditionInput): Promise<{ inserted: boolean }> {
      const inserted = await tx<{ id: string }[]>`
        insert into public.editions
          (date, slot, style, published_at, next_edition_at, payload, reads_used)
        values (
          ${input.date}::date,
          ${input.slot},
          ${input.style},
          ${input.published_at}::timestamptz,
          ${input.next_edition_at}::timestamptz,
          ${tx.json(input.payload as postgres.JSONValue)}::jsonb,
          ${input.reads_used}::int
        )
        on conflict (date, slot) do nothing
        returning id
      `;
      const editionId = inserted[0]?.id;
      if (editionId === undefined) return { inserted: false };

      if (input.stories.length > 0) {
        await tx`
          insert into public.stories (edition_id, section_key, story_key, position)
          select ${editionId}::uuid, s.section_key, s.story_key, s.position
          from unnest(
            ${input.stories.map((s) => s.section_key)}::text[],
            ${input.stories.map((s) => s.story_key)}::text[],
            ${input.stories.map((s) => s.position)}::int[]
          ) as s(section_key, story_key, position)
        `;
      }
      return { inserted: true };
    },
  };
}

/** Null when CAUGHTUP_PUBLISHER_DB_URL is unset or blank (route answers 503). */
export function getPublisherStore(): EditionStore | null {
  const url = process.env.CAUGHTUP_PUBLISHER_DB_URL?.trim();
  if (!url) return null;

  const sql = publisherSql(url);
  return {
    withTransaction<T>(fn: (tx: EditionStoreTx) => Promise<T>): Promise<T> {
      // One transaction for the edition row and all of its story rows.
      return sql.begin((tx) => fn(storeTx(tx))) as Promise<T>;
    },
  };
}

export function resetPublisherStoreForTests(): void {
  const previous = client;
  client = null;
  if (previous !== null) {
    void previous.end({ timeout: 0 }).catch(() => undefined);
  }
}
