import { Masthead } from "@/components/edition/Masthead";
import { FolioStrip } from "@/components/hub/FolioStrip";
import { OnboardingWizard } from "@/components/hub/OnboardingWizard";
import { ReadingThemeBoot } from "@/components/hub/ReadingThemeBoot";
import { settingsMastheadView } from "@/components/hub/hub-view";
import type { HubUser } from "@/lib/hub/account";
import type { ReaderConfig } from "@/lib/reader-config/types";

export function OnboardingView({
  user,
  readerConfig,
  now,
}: {
  user: HubUser;
  readerConfig: ReaderConfig;
  now: Date;
}) {
  return (
    <div className="ed hub hub--onboarding">
      <ReadingThemeBoot theme={readerConfig.readingTheme} />
      <Masthead view={settingsMastheadView(now)} label="Setup" />
      <FolioStrip user={user} page="settings" previous={null} />
      <main className="hub-main hub-main--onboarding">
        <div className="hub-head">
          <div>
            <h2 className="hub-title">Personalize your edition</h2>
            <p className="hub-sub">Three quick steps — you can change everything later in Settings.</p>
          </div>
        </div>
        <OnboardingWizard initial={readerConfig} />
      </main>
    </div>
  );
}