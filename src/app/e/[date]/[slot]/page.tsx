import { notFound } from "next/navigation";
import { Edition } from "@/components/edition/Edition";
import type { EditionTasteContext } from "@/components/edition/TasteTaps";
import { EditionPager } from "@/components/hub/EditionPager";
import { FolioStrip } from "@/components/hub/FolioStrip";
import { resolveEditionTheme } from "@/lib/edition-themes/registry";
import { requireMatt } from "@/lib/auth/require-matt";
import { fallbackReaderConfig, readerConfigFromRow } from "@/lib/reader-config/row";
import { toEditionView } from "@/lib/edition-view";
import { parseEditionParams } from "@/lib/editions";
import { payloadNextEditionAt, readAdjacentEditions, readLatestEditionRef } from "@/lib/hub/editions";
import { PersonalizeSetupBanner } from "@/components/hub/PersonalizeSetupBanner";
import { readerHasConfiguredHandles } from "@/lib/reader-config/handles";
import { isStoryKey, VOTE_VALUES, type VoteValue } from "@/lib/taste/vote-input";
import "@/app/edition.css";
import "@/app/edition-themes.css";
import "@/app/hub.css";

interface EditionRow {
  id: string;
  date: string;
  slot: string;
  style: string;
  payload: unknown;
}

/** Own votes for this edition, keyed by story; anything unexpected is skipped. */
function toVotes(rows: unknown): Record<string, VoteValue> {
  const votes: Record<string, VoteValue> = Object.create(null) as Record<string, VoteValue>;
  if (!Array.isArray(rows)) return votes;
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { story_key: storyKey, vote } = row as { story_key?: unknown; vote?: unknown };
    if (!isStoryKey(storyKey)) continue;
    if (!(VOTE_VALUES as readonly unknown[]).includes(vote)) continue;
    votes[storyKey] = vote as VoteValue;
  }
  return votes;
}

export default async function EditionPage({
  params,
}: {
  params: Promise<{ date: string; slot: string }>;
}) {
  const { supabase, user } = await requireMatt();

  const raw = await params;
  const parsed = parseEditionParams(raw.date, raw.slot);
  if (!parsed) notFound();

  const [editionResult, configResult] = await Promise.all([
    supabase
      .from("editions")
      .select("id, date, slot, style, payload")
      .eq("date", parsed.date)
      .eq("slot", parsed.slot)
      .maybeSingle(),
    supabase.from("reader_config").select("*").eq("id", "default").maybeSingle(),
  ]);

  const { data, error } = editionResult;
  if (error || !data) notFound();
  const edition = data as EditionRow;

  const readerConfig =
    configResult.data && !configResult.error
      ? readerConfigFromRow({
          id: String(configResult.data.id),
          sections: configResult.data.sections,
          never_miss_handles: configResult.data.never_miss_handles as string[],
          schedule_slots: configResult.data.schedule_slots as string[],
          timezone: String(configResult.data.timezone),
          style_mode: String(configResult.data.style_mode),
          reading_theme: String(configResult.data.reading_theme),
          muted_topics: configResult.data.muted_topics as string[] | null | undefined,
          editors_note: configResult.data.editors_note as string | null | undefined,
        }) ?? fallbackReaderConfig()
      : fallbackReaderConfig();
  const editionTheme = resolveEditionTheme(readerConfig.styleMode, edition.date);

  // Matt's own votes on this edition, as Matt (RLS). A failed read (error
  // result or thrown rejection) only means nothing shows pressed; the page
  // never 404s or 500s because of votes.
  let votes: Record<string, VoteValue> = toVotes(null);
  try {
    const { data: voteRows, error: votesError } = await supabase
      .from("taste_votes")
      .select("story_key, vote")
      .eq("user_id", user.id)
      .eq("edition_id", edition.id);
    if (!votesError) votes = toVotes(voteRows);
  } catch {
    // Keep no votes. Nothing is logged: the error may carry IDs.
  }
  const taste: EditionTasteContext = { date: parsed.date, slot: parsed.slot, votes };

  const view = toEditionView(edition.payload, { date: edition.date, slot: edition.slot });

  const { previous, next, isNewest } = await readAdjacentEditions(supabase, parsed);
  const latest = isNewest ? parsed : await readLatestEditionRef(supabase);

  return (
    <Edition
      view={view}
      theme={editionTheme}
      taste={taste}
      folio={<FolioStrip user={user} page="edition" previous={previous} current={parsed} latest={latest} />}
      personalizeBanner={
        <PersonalizeSetupBanner show={!readerHasConfiguredHandles(readerConfig)} />
      }
      pager={
        <EditionPager
          previous={previous}
          next={next}
          nextEditionAt={payloadNextEditionAt(edition.payload)}
        />
      }
    />
  );
}
