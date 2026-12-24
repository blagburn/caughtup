import "server-only";
import postgres, { type Sql } from "postgres";
import { fallbackReaderConfig, readerConfigFromRow, type ReaderConfigRow } from "@/lib/reader-config/row";
import type { ReaderConfig } from "@/lib/reader-config/types";

/*
 * Read-only reader_config for GET /api/config (specs/reader-customization.md).
 * Connects as caughtup_publisher; RLS allows select on the singleton row.
 */

export interface ReaderConfigReader {
  readConfig(): Promise<ReaderConfig | null>;
}

let client: Sql | null = null;
let override: ReaderConfigReader | null = null;

function readerSql(url: string): Sql {
  if (client === null) {
    client = postgres(url, {
      prepare: false,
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

export function getReaderConfigReader(): ReaderConfigReader | null {
  const url = process.env.CAUGHTUP_PUBLISHER_DB_URL?.trim();
  if (!url) return null;

  const sql = readerSql(url);
  return {
    async readConfig(): Promise<ReaderConfig | null> {
      const rows = await sql<ReaderConfigRow[]>`
        select id, sections, never_miss_handles, schedule_slots, timezone, style_mode, reading_theme, muted_topics, editors_note
        from public.reader_config
        where id = 'default'
        limit 1
      `;
      const row = rows[0];
      if (!row) return fallbackReaderConfig();
      return readerConfigFromRow(row);
    },
  };
}

export function setReaderConfigReaderForTests(reader: ReaderConfigReader | null): void {
  override = reader;
}

export function getReaderConfigReaderOverride(): ReaderConfigReader | null {
  return override;
}

export function resetReaderConfigReaderForTests(): void {
  override = null;
  const previous = client;
  client = null;
  if (previous !== null) {
    void previous.end({ timeout: 0 }).catch(() => undefined);
  }
}