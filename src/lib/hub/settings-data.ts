import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildTasteSummary,
  type TasteRecentItem,
  type TasteSummary,
  type TasteVoteRow,
} from "@/lib/taste/summary";
import { isCalendarDate } from "@/lib/hub/format";

/*
 * Settings page taste data (specs/hub-settings.md "Settings page data").
 * Reads only the given server user's votes from the last 30 days, as that
 * user (RLS is the second gate), joined to their edition for the story text.
 * Counts and handles come from the unchanged buildTasteSummary.
 */

export const SETTINGS_WINDOW_DAYS = 30;
export const SETTINGS_RECENT_LIMIT = 20;
const VOTE_READ_LIMIT = 1000;
const DAY_MS = 86_400_000;

export interface SettingsRecentItem extends TasteRecentItem {
  id: string;
}

export interface SettingsData {
  summary: TasteSummary;
  recent: SettingsRecentItem[];
  loadError: boolean;
}

interface RawVote {
  id: unknown;
  section_key: unknown;
  story_key: unknown;
  vote: unknown;
  updated_at: unknown;
  editions: unknown;
}

interface VoteWithId {
  id: string;
  row: TasteVoteRow;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findStory(payload: unknown, sectionKey: unknown, storyKey: unknown): Record<string, unknown> | null {
  if (!isRecord(payload) || !Array.isArray(payload.sections)) return null;
  for (const section of payload.sections) {
    if (!isRecord(section) || section.key !== sectionKey || !Array.isArray(section.stories)) continue;
    for (const story of section.stories) {
      if (isRecord(story) && story.key === storyKey) return story;
    }
  }
  return null;
}

function toVote(raw: unknown): VoteWithId | null {
  if (!isRecord(raw)) return null;
  const vote = raw as unknown as RawVote;
  if (typeof vote.id !== "string") return null;
  const edition = Array.isArray(vote.editions) ? vote.editions[0] : vote.editions;
  if (!isRecord(edition) || !isCalendarDate(edition.date)) return null;
  const story = findStory(edition.payload, vote.section_key, vote.story_key);
  return {
    id: vote.id,
    row: {
      vote: vote.vote as string,
      section_key: vote.section_key as string,
      story_key: vote.story_key as string,
      updated_at: vote.updated_at as string,
      date: edition.date as string,
      slot: edition.slot as string,
      kicker: story?.kicker ?? null,
      headline: story?.headline ?? null,
      sources: story?.sources ?? null,
    },
  };
}

/** The vote behind a summary item: same story, time, edition and vote. */
function matchesItem(item: TasteRecentItem, row: TasteVoteRow): boolean {
  const time = new Date(row.updated_at).getTime();
  return (
    row.story_key === item.storyKey &&
    !Number.isNaN(time) &&
    new Date(time).toISOString() === item.votedAt &&
    row.date === item.date &&
    row.slot === item.slot &&
    row.section_key === item.section &&
    row.vote === item.vote
  );
}

function emptyData(now: Date): SettingsData {
  return {
    summary: buildTasteSummary([], { windowDays: SETTINGS_WINDOW_DAYS, now }),
    recent: [],
    loadError: true,
  };
}

export async function readSettingsData(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<SettingsData> {
  const cutoff = new Date(now.getTime() - SETTINGS_WINDOW_DAYS * DAY_MS).toISOString();

  let data: unknown;
  try {
    const result = await supabase
      .from("taste_votes")
      .select("id, section_key, story_key, vote, updated_at, editions(date, slot, payload)")
      .eq("user_id", userId)
      .gte("updated_at", cutoff)
      .order("updated_at", { ascending: false })
      .limit(VOTE_READ_LIMIT);
    if (result.error) return emptyData(now);
    data = result.data;
  } catch {
    return emptyData(now);
  }

  const votes = (Array.isArray(data) ? data : [])
    .map(toVote)
    .filter((vote): vote is VoteWithId => vote !== null);
  const summary = buildTasteSummary(
    votes.map((vote) => vote.row),
    { windowDays: SETTINGS_WINDOW_DAYS, now },
  );

  const recent: SettingsRecentItem[] = [];
  for (const item of summary.recent.slice(0, SETTINGS_RECENT_LIMIT)) {
    const match = votes.find((vote) => matchesItem(item, vote.row));
    if (match) recent.push({ ...item, id: match.id });
  }

  return { summary, recent, loadError: false };
}
