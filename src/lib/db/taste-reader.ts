import "server-only";
import postgres, { type Sql } from "postgres";
import type { TasteVoteRow } from "@/lib/taste/summary";

/*
 * Read-only source for GET /api/taste (specs/taste-taps.md).
 *
 * Its own postgres client on CAUGHTUP_PUBLISHER_DB_URL, connecting as
 * `caughtup_publisher`, which has column-level SELECT on taste_votes (never
 * user_id) and nothing else new. Same client options as the publisher store.
 * `days` is a bound parameter of the tagged template, never string-built.
 * The connection string and DB errors are never logged.
 */

export interface TasteReader {
  readRecentVotes(days: number): Promise<readonly TasteVoteRow[]>;
}

let client: Sql | null = null;
let override: TasteReader | null = null;

function readerSql(url: string): Sql {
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

/** Null when CAUGHTUP_PUBLISHER_DB_URL is unset or blank (route answers 503). */
export function getTasteReader(): TasteReader | null {
  const url = process.env.CAUGHTUP_PUBLISHER_DB_URL?.trim();
  if (!url) return null;

  const sql = readerSql(url);
  return {
    async readRecentVotes(days: number): Promise<readonly TasteVoteRow[]> {
      return sql<TasteVoteRow[]>`
        select v.vote, v.section_key, v.story_key, v.updated_at, e.date::text as date, e.slot,
               st.story -> 'kicker' as kicker, st.story -> 'headline' as headline,
               st.story -> 'sources' as sources
        from public.taste_votes v
        join public.editions e on e.id = v.edition_id
        left join lateral (
          select s as story
          from jsonb_array_elements(e.payload -> 'sections') sec,
               jsonb_array_elements(sec -> 'stories') s
          where sec ->> 'key' = v.section_key and s ->> 'key' = v.story_key
          limit 1
        ) st on true
        where v.updated_at >= now() - make_interval(days => ${days})
        order by v.updated_at desc, v.story_key
        limit 500
      `;
    },
  };
}

/** Test seam: a fake reader the route uses instead of the real one (null clears it). */
export function setTasteReaderForTests(reader: TasteReader | null): void {
  override = reader;
}

export function getTasteReaderOverride(): TasteReader | null {
  return override;
}

export function resetTasteReaderForTests(): void {
  override = null;
  const previous = client;
  client = null;
  if (previous !== null) {
    void previous.end({ timeout: 0 }).catch(() => undefined);
  }
}
