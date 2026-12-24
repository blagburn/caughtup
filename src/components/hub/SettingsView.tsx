import Link from "next/link";
import { Masthead } from "@/components/edition/Masthead";
import { SECTION_KEYS, type SectionKey } from "@/lib/publish/validate";
import { signInMethodLabel, type HubUser } from "@/lib/hub/account";
import { formatShortDate, slotLabel } from "@/lib/hub/format";
import type { SettingsData, SettingsRecentItem } from "@/lib/hub/settings-data";
import { SignOutForm } from "./AccountMenu";
import { FolioStrip } from "./FolioStrip";
import { settingsMastheadView } from "./hub-view";
import type { ReaderConfig } from "@/lib/reader-config/types";
import { readerHasConfiguredHandles } from "@/lib/reader-config/handles";
import { ReaderConfigEditor } from "./ReaderConfigEditor";
import { PersonalizeSetupBanner } from "./PersonalizeSetupBanner";
import { ReadingThemeBoot } from "./ReadingThemeBoot";
import { SettingsControls, type SettingsRecentTap } from "./SettingsControls";
import { SettingsRail } from "./SettingsRail";

const SECTION_NAMES: Record<SectionKey, string> = {
  front: "Front Page",
  ai: "AI & Tech",
  baseball: "Baseball",
  faith: "Faith",
  markets: "Markets",
  people: "Your People",
};

const RAIL = [
  { id: "reader-sections", title: "Sections", short: "Sections" },
  { id: "never-miss", title: "Never miss", short: "Never miss" },
  { id: "reader-personalization", title: "Personalization", short: "Personal" },
  { id: "reader-schedule", title: "Schedule", short: "Schedule" },
  { id: "reader-style", title: "Theme", short: "Theme" },
  { id: "taste", title: "Taste taps", short: "Taste" },
  { id: "account", title: "Account", short: "Account" },
] as const;

const TOP_HANDLES = 8;

function toTap(item: SettingsRecentItem): SettingsRecentTap {
  const meta = [
    `${formatShortDate(item.date)} ${slotLabel(item.slot)}`,
    SECTION_NAMES[item.section],
    item.handles.join(", "),
  ]
    .filter((part) => part.length > 0)
    .join(" · ");
  return { id: item.id, headline: item.headline ?? "Untitled story", vote: item.vote, meta };
}

function BlockHead({ title, aside }: { title: string; aside: string }) {
  return (
    <div className="hub-block-head">
      <h3 className="hub-block-title">{title}</h3>
      <p className="hub-block-aside">{aside}</p>
    </div>
  );
}

export function SettingsView({
  user,
  data,
  readerConfig,
  now,
}: {
  user: HubUser;
  data: SettingsData;
  readerConfig: ReaderConfig;
  now: Date;
}) {
  const { summary, recent, loadError } = data;
  const { more, less } = summary.totals;
  const method = signInMethodLabel(user.app_metadata?.provider);

  return (
    <div className="ed hub">
      <ReadingThemeBoot theme={readerConfig.readingTheme} />
      <Masthead view={settingsMastheadView(now)} label="Settings" />
      <FolioStrip user={user} page="settings" previous={null} />
      <PersonalizeSetupBanner show={!readerHasConfiguredHandles(readerConfig)} />
      <main className="hub-main">
        <div className="hub-head">
          <div>
            <h2 className="hub-title">Settings</h2>
            <p className="hub-sub">Reader preferences, taste-tap history, and account</p>
          </div>
          <div className="hub-head-actions">
            <Link className="hub-btn hub-btn--solid" href="/onboarding" prefetch={false}>
              Run setup guide →
            </Link>
          </div>
        </div>

        <div className="hub-settings">
          <SettingsRail items={RAIL} />

          <div className="hub-blocks">
            <ReaderConfigEditor initial={readerConfig} />

            <section className="hub-block" id="taste">
              <BlockHead title="Taste taps" aside="Last 30 days" />
              {loadError ? <p className="hub-error">Taste taps could not be loaded.</p> : null}
              <div className="hub-stats">
                <div className="hub-stat">
                  <p className="hub-label"><span className="hub-stat-full">Total taps</span><span className="hub-stat-short">Total</span></p>
                  <p className="hub-stat-num" data-taste-count="total">{more + less}</p>
                </div>
                <div className="hub-stat">
                  <p className="hub-label hub-label--link"><span className="hub-stat-full">More like this</span><span className="hub-stat-short">More</span></p>
                  <p className="hub-stat-num hub-stat-num--more" data-taste-count="more">{more}</p>
                </div>
                <div className="hub-stat">
                  <p className="hub-label"><span className="hub-stat-full">Less like this</span><span className="hub-stat-short">Less</span></p>
                  <p className="hub-stat-num hub-stat-num--less" data-taste-count="less">{less}</p>
                </div>
              </div>
              <div className="hub-handles">
                <p className="hub-label">Top sources</p>
                {summary.handles.length === 0 ? (
                  <p className="hub-note">None yet.</p>
                ) : (
                  <ul className="hub-handle-list">
                    {summary.handles.slice(0, TOP_HANDLES).map((handle) => (
                      <li key={handle.handle}>
                        <span className="hub-handle">{handle.handle}</span>
                        <span className="hub-handle-counts">{` ${handle.more} more · ${handle.less} less`}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <SettingsControls recent={recent.map(toTap)} />
            </section>

            <section className="hub-block" id="sections">
              <BlockHead title="Sections" aside="6 sections" />
              <ul className="hub-sec-list">
                {SECTION_KEYS.map((key) => (
                  <li key={key} className="hub-sec" data-section-key={key}>
                    <span className="hub-sec-name">{SECTION_NAMES[key]}</span>
                    <span className="hub-sec-counts">
                      <span data-taste-count="more">{summary.sections[key].more}</span>
                      {" more · "}
                      <span data-taste-count="less">{summary.sections[key].less}</span>
                      {" less"}
                    </span>
                    <span className={key === "front" ? "hub-sec-status" : "hub-sec-status hub-sec-status--link"}>
                      {key === "front" ? "ALWAYS ON" : "INCLUDED"}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="hub-note">
                Sections with no stories are left out of an edition. Counts are your taps from the last 30 days.
              </p>
            </section>

            <section className="hub-block" id="account">
              <BlockHead title="Account" aside="Signed in" />
              <dl className="hub-facts">
                <div className="hub-fact">
                  <dt className="hub-label">Email</dt>
                  <dd className="hub-fact-value hub-fact-value--serif">{user.email ?? ""}</dd>
                </div>
                <div className="hub-fact">
                  <dt className="hub-label">Sign-in method</dt>
                  <dd className="hub-fact-value">{method}</dd>
                </div>
                <div className="hub-fact">
                  <dt className="hub-label">Access</dt>
                  <dd className="hub-fact-value">Private reader</dd>
                </div>
              </dl>
              <div className="hub-account-foot">
                <p className="hub-note">Signing out ends your session on this browser.</p>
                <SignOutForm />
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
