import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { Edition } from "@/components/edition/Edition";
import { ArchiveView } from "@/components/hub/ArchiveView";
import { EditionPager } from "@/components/hub/EditionPager";
import { FolioStrip } from "@/components/hub/FolioStrip";
import { SettingsView } from "@/components/hub/SettingsView";
import { toEditionView } from "@/lib/edition-view";
import type { HubUser } from "@/lib/hub/account";
import {
  getAdjacentEditions,
  getLatestEdition,
  payloadNextEditionAt,
  type HubEditionRow,
} from "@/lib/hub/editions";
import { readSettingsData, type SettingsData } from "@/lib/hub/settings-data";
import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import editionFixture from "../tests/fixtures/edition-b.json";

/*
 * Fixture-only renders of the hub pages for scripts/render-hub-fixture.mjs.
 * No network, no Supabase, no env: every row below is made up here, and the
 * settings data goes through readSettingsData with an in-memory client.
 */

export type HubFixturePage = "edition" | "archive" | "settings";

export interface HubFixtureProps {
  page: HubFixturePage;
  settings: SettingsData | null;
}

declare global {
  interface Window {
    __HUB_FIXTURE__?: HubFixtureProps;
    __HYDRATED__?: boolean;
  }
}

const USER: HubUser = { email: "reader@example.com", app_metadata: { provider: "google" } };
const NOW = new Date("2026-11-27T18:00:00Z");

function story(key: string, headline: string, extra: Record<string, unknown> = {}) {
  return {
    key,
    kicker: "Briefing",
    headline,
    summary: "Fixture summary.",
    why: "Fixture reason.",
    sources: [
      {
        href: "https://x.com/fixture_desk/status/1861000000000000001",
        handle: "@fixture_desk",
        title: "Fixture post",
      },
    ],
    ...extra,
  };
}

function payload(date: string, slot: string, headline: string, nextEditionAt: string | null) {
  return {
    schemaVersion: 1,
    date,
    slot,
    publishedAt: slot === "morning" ? `${date}T12:30:00Z` : `${date}T00:30:00Z`,
    nextEditionAt,
    sections: [{ key: "front", title: "Front Page", stories: [story("front-lead", headline)] }],
  };
}

function row(date: string, slot: string, headline: string, nextEditionAt: string | null = null): HubEditionRow {
  return { id: `${date}-${slot}`, date, slot, style: "B", payload: payload(date, slot, headline, nextEditionAt) };
}

/** Newest morning with its evening still pending; Nov 26 is a gap day with no edition. */
const ARCHIVE_ROWS: HubEditionRow[] = [
  row("2026-11-27", "morning", "Dow falls 1,100 and closes below 50,000", "2026-11-28T00:30:00Z"),
  row("2026-11-25", "evening", "Fed minutes point to a December pause on rates"),
  row("2026-11-25", "morning", "Apple is building its own on-device AI agent"),
  { ...row("2026-11-24", "evening", ""), payload: editionFixture },
  row("2026-11-24", "morning", "New open-weights model tops the coding leaderboard"),
  row("2026-11-23", "evening", "Lions rally late; Bears eye draft board"),
  row("2026-10-31", "morning", "October closes with the best month for bonds since spring"),
];

const SECTION_ROTATION = ["front", "ai", "baseball", "markets", "people", "faith"] as const;

function voteRows() {
  const headlines = [
    "Anthropic's first day: up 34%, closed up 17%",
    "Apple is building its own AI agent",
    "Vesia wants three years; Cubs eye Duran and Sato",
    "Oil slides 3% on a surprise inventory build",
    "A friend's note-taking app hits number one on Product Hunt",
    "Advent readings and reflections from three pastors",
    "Ten-year yield drops to its lowest since August",
  ];
  return headlines.map((headline, index) => {
    const section = SECTION_ROTATION[index % SECTION_ROTATION.length]!;
    const key = `tap-story-${index}`;
    return {
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, "0")}`,
      section_key: section,
      story_key: key,
      vote: index % 3 === 2 ? "less" : "more",
      updated_at: new Date(NOW.getTime() - index * 5 * 3_600_000).toISOString(),
      editions: {
        date: index < 3 ? "2026-11-27" : "2026-11-25",
        slot: index < 3 ? "morning" : "evening",
        payload: {
          sections: [
            {
              key: section,
              stories: [
                story(key, headline, {
                  sources: [{ handle: index % 2 === 0 ? "@markets_desk" : "@device_beat" }],
                }),
              ],
            },
          ],
        },
      },
    };
  });
}

function memoryClient(rows: unknown[]): SupabaseClient {
  const builder = {
    select: () => builder,
    eq: () => builder,
    gte: () => builder,
    order: () => builder,
    limit: () => builder,
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve),
  };
  return { from: () => builder } as unknown as SupabaseClient;
}

export async function loadHubFixture(page: HubFixturePage): Promise<HubFixtureProps> {
  if (page !== "settings") return { page, settings: null };
  return { page, settings: await readSettingsData(memoryClient(voteRows()), "fixture-user", NOW) };
}

function EditionFixture() {
  const current = { date: "2026-11-24", slot: "evening" as const };
  const { previous, next } = getAdjacentEditions(ARCHIVE_ROWS, current);
  const latest = getLatestEdition(ARCHIVE_ROWS);
  return (
    <Edition
      view={toEditionView(editionFixture, current)}
      theme="gazette"
      taste={{ ...current, votes: {} }}
      folio={<FolioStrip user={USER} page="edition" previous={previous} current={current} latest={latest} />}
      pager={
        <EditionPager
          previous={previous}
          next={next}
          nextEditionAt={payloadNextEditionAt(editionFixture)}
        />
      }
    />
  );
}

function HubFixture({ page, settings }: HubFixtureProps) {
  useEffect(() => {
    window.__HYDRATED__ = true;
  }, []);

  const defaultReaderConfig = DEFAULT_READER_CONFIG;

  if (page === "archive") {
    return (
      <ArchiveView
        user={USER}
        rows={ARCHIVE_ROWS}
        filter="all"
        loadError={false}
        readerConfig={defaultReaderConfig}
      />
    );
  }
  if (page === "settings" && settings) {
    return (
      <SettingsView
        user={USER}
        data={settings}
        readerConfig={defaultReaderConfig}
        now={NOW}
      />
    );
  }
  return <EditionFixture />;
}

export function createHubElement(props: HubFixtureProps) {
  return <HubFixture {...props} />;
}

if (typeof document !== "undefined") {
  const root = document.getElementById("hub-root");
  const props = window.__HUB_FIXTURE__;
  if (root && props) hydrateRoot(root, createHubElement(props));
}
