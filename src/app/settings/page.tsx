import { SettingsView } from "@/components/hub/SettingsView";
import { requireMatt } from "@/lib/auth/require-matt";
import { readSettingsData } from "@/lib/hub/settings-data";
import { fallbackReaderConfig, readerConfigFromRow } from "@/lib/reader-config/row";
import "@/app/edition.css";
import "@/app/hub.css";

export default async function SettingsPage() {
  // Server-side owner check before any read; votes are read as Matt (RLS)
  // and filtered to the server user's id.
  const { supabase, user } = await requireMatt();
  const [data, configRow] = await Promise.all([
    readSettingsData(supabase, user.id),
    supabase.from("reader_config").select("*").eq("id", "default").maybeSingle(),
  ]);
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
  return <SettingsView user={user} data={data} readerConfig={readerConfig} now={new Date()} />;
}
