import Link from "next/link";
import { Masthead } from "@/components/edition/Masthead";
import { toEditionView } from "@/lib/edition-view";
import { editionTitle } from "@/lib/editions";
import type { HubUser } from "@/lib/hub/account";
import { type Slot } from "@/lib/editions";
import {
  archiveDisplaySlots,
  archiveVisibleSlots,
  editionHref,
  getLatestEdition,
  groupArchiveEditions,
  payloadNextEditionAt,
  type ArchiveDate,
  type ArchiveFilter,
  type HubEditionRow,
  type ValidEditionRow,
} from "@/lib/hub/editions";
import { formatCentralTime, formatMonth, formatShortDate, slotLabel } from "@/lib/hub/format";
import { readerHasConfiguredHandles } from "@/lib/reader-config/handles";
import type { ReaderConfig } from "@/lib/reader-config/types";
import { FolioStrip } from "./FolioStrip";
import { PersonalizeSetupBanner } from "./PersonalizeSetupBanner";
import { hubMastheadView } from "./hub-view";

const FILTER_DEFS: ReadonlyArray<{ value: ArchiveFilter; label: string; href: string }> = [
  { value: "all", label: "All", href: "/archive" },
  { value: "morning", label: "Morning", href: "/archive?slot=morning" },
  { value: "midday", label: "Midday", href: "/archive?slot=midday" },
  { value: "evening", label: "Evening", href: "/archive?slot=evening" },
];

function publishedTime(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  return formatCentralTime((payload as Record<string, unknown>).publishedAt);
}

function EditionCell({ row }: { row: ValidEditionRow }) {
  const href = editionHref(row);
  const time = publishedTime(row.payload);
  return (
    <div className="hub-cell" data-slot={row.slot}>
      <p className="hub-cell-kicker">
        <span className="hub-kicker">{slotLabel(row.slot)}</span>
        {time ? <span className="hub-cell-time">{` · ${time}`}</span> : null}
      </p>
      {href ? (
        <Link className="hub-cell-link" href={href} prefetch={false}>
          {editionTitle(row.payload)}
        </Link>
      ) : null}
    </div>
  );
}

function MissingCell({ slot, note }: { slot: Slot; note: string | null }) {
  return (
    <div className="hub-cell hub-cell--missing" data-slot={slot}>
      <p className="hub-cell-kicker">
        <span className="hub-kicker hub-kicker--muted">{slotLabel(slot)}</span>
      </p>
      {note ? <p className="hub-cell-note">{note}</p> : null}
    </div>
  );
}

/** Text for a missing slot: arrival time for the later slot on the newest date only. */
function missingNote(entry: ArchiveDate, slot: Slot, isNewest: boolean): string | null {
  if (isNewest && slot === "evening" && (entry.midday ?? entry.morning)) {
    const prior = entry.midday ?? entry.morning;
    const time = prior ? formatCentralTime(payloadNextEditionAt(prior.payload)) : null;
    return time ? `Arrives at ${time}` : null;
  }
  if (slot === "morning") return "No morning edition";
  if (slot === "midday") return "No midday edition";
  return "No evening edition";
}

function LatestBanner({ latest }: { latest: ValidEditionRow }) {
  const href = editionHref(latest);
  if (!href) return null;
  return (
    <section className="hub-latest" aria-label="Latest edition">
      <div className="hub-latest-text">
        <p className="hub-kicker hub-kicker--link">
          {`Latest · ${formatShortDate(latest.date)} · ${slotLabel(latest.slot)}`}
        </p>
        <p className="hub-latest-title">{editionTitle(latest.payload)}</p>
      </div>
      <Link className="hub-btn hub-btn--solid" href={href} prefetch={false}>
        READ EDITION →
      </Link>
    </section>
  );
}

export function ArchiveView({
  user,
  rows,
  filter,
  loadError,
  readerConfig,
}: {
  user: HubUser;
  rows: readonly HubEditionRow[];
  filter: ArchiveFilter;
  loadError: boolean;
  readerConfig: ReaderConfig;
}) {
  const latest = loadError ? null : getLatestEdition(rows);
  const groups = loadError ? [] : groupArchiveEditions(rows);
  const newestDate = groups[0]?.dates[0]?.date ?? null;
  const latestView = latest ? toEditionView(latest.payload, latest) : null;
  const displaySlots = archiveDisplaySlots(readerConfig, rows);
  const slots = archiveVisibleSlots(filter, readerConfig, rows);
  const filters = FILTER_DEFS.filter(
    (item) => item.value === "all" || displaySlots.includes(item.value),
  );
  const sub =
    displaySlots.length === 1
      ? `${slotLabel(displaySlots[0]!)} issues · Times shown in CT`
      : displaySlots.length === 2
        ? `${slotLabel(displaySlots[0]!)} & ${slotLabel(displaySlots[1]!).toLowerCase()} issues · Times shown in CT`
        : "Morning, midday & evening issues · Times shown in CT";

  return (
    <div className="ed hub">
      <Masthead
        view={hubMastheadView({
          dateLong: latestView?.dateLong ?? null,
          nextEditionTime: latestView?.nextEditionTime ?? null,
        })}
        label="Archive"
      />
      <FolioStrip user={user} page="archive" previous={null} latest={latest} />
      <PersonalizeSetupBanner show={!readerHasConfiguredHandles(readerConfig)} />
      <main className="hub-main">
        <div className="hub-head">
          <div>
            <h2 className="hub-title">Past editions</h2>
            <p className="hub-sub">{sub}</p>
          </div>
          <nav className="hub-filter" aria-label="Filter editions">
            {filters.map((item) => (
              <Link
                key={item.value}
                className="hub-filter-link"
                href={item.href}
                prefetch={false}
                aria-current={item.value === filter ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {loadError ? (
          <p className="hub-empty">The archive could not be loaded.</p>
        ) : groups.length === 0 ? (
          <p className="hub-empty">No editions yet.</p>
        ) : (
          <>
            {latest ? <LatestBanner latest={latest} /> : null}
            <div className="hub-rail">
              {groups.map((group) => (
                <div className="hub-month" key={group.month}>
                  <div className={`hub-month-head hub-cols-${slots.length}`}>
                    <h3 className="hub-month-title">{formatMonth(group.month)}</h3>
                    {slots.map((slot) => (
                      <span key={slot} className="hub-col-label">{`${slotLabel(slot)} edition`}</span>
                    ))}
                  </div>
                  {group.dates.map((entry) => {
                    const isNewest = entry.date === newestDate;
                    return (
                      <article
                        key={entry.date}
                        className={`hub-date hub-cols-${slots.length}`}
                        data-archive-date={entry.date}
                      >
                        <div className="hub-date-head">
                          <h4 className="hub-date-title">{formatShortDate(entry.date)}</h4>
                          {isNewest ? <p className="hub-date-note">Newest</p> : null}
                        </div>
                        {slots.map((slot) => {
                          const row = entry[slot];
                          return row ? (
                            <EditionCell key={slot} row={row} />
                          ) : (
                            <MissingCell key={slot} slot={slot} note={missingNote(entry, slot, isNewest)} />
                          );
                        })}
                      </article>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
