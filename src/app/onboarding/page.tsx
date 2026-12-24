import { OnboardingView } from "@/components/hub/OnboardingView";
import { requireMatt } from "@/lib/auth/require-matt";
import { fallbackReaderConfig, readerConfigFromRow } from "@/lib/reader-config/row";
import "@/app/edition.css";
import "@/app/edition-themes.css";
import "@/app/hub.css";

export default async function OnboardingPage() {
  const { supabase, user } = await requireMatt();
  const configRow = await supabase.from("reader_config").select("*").eq("id", "default").maybeSingle();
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

  return <OnboardingView user={user} readerConfig={readerConfig} now={new Date()} />;
}