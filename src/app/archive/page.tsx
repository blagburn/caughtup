import { ArchiveView } from "@/components/hub/ArchiveView";
import { requireMatt } from "@/lib/auth/require-matt";
import { fallbackReaderConfig, readerConfigFromRow } from "@/lib/reader-config/row";
import { normalizeArchiveFilter, readHubEditions } from "@/lib/hub/editions";
import "@/app/edition.css";
import "@/app/hub.css";

export default async function ArchivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Server-side owner check before any read; queries run as Matt (RLS).
  const { supabase, user } = await requireMatt();
  const [editionsResult, configRow] = await Promise.all([
    readHubEditions(supabase),
    supabase.from("reader_config").select("*").eq("id", "default").maybeSingle(),
  ]);
  const { rows, error } = editionsResult;
  const filter = normalizeArchiveFilter((await searchParams).slot);
  const readerConfig =
    configRow.data && !configRow.error
      ? readerConfigFromRow({
          id: String(configRow.data.id),
          sections: configRow.data.sections,
          never_miss_handles: configRow.data.never_miss_handles as string[],
          schedule_slots: configRow.data.schedule_slots as string[],
          timezone: String(configRow.data.timezone),
          style_mode: String(configRow.data.style_mode),
          reading_theme: String(configRow.data.reading_theme),
          muted_topics: configRow.data.muted_topics as string[] | null | undefined,
          editors_note: configRow.data.editors_note as string | null | undefined,
        }) ?? fallbackReaderConfig()
      : fallbackReaderConfig();

  return (
    <ArchiveView user={user} rows={rows} filter={filter} loadError={error} readerConfig={readerConfig} />
  );
}
