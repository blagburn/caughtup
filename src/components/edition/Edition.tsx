import type { ReactNode } from "react";
import type { EditionThemeId } from "@/lib/edition-themes/types";
import type { EditionView } from "@/lib/edition-view";
import { CaughtUpFooter } from "./CaughtUpFooter";
import { FrontPage } from "./FrontPage";
import { Masthead } from "./Masthead";
import { SectionBlock } from "./SectionBlock";
import type { EditionTasteContext } from "./TasteTaps";

/**
 * Renders one edition in the reader's chosen newspaper theme (from settings).
 * `folio` sits under the masthead rule and `pager` under the footer.
 */
export function Edition({
  view,
  theme,
  taste,
  folio,
  pager,
  personalizeBanner,
}: {
  view: EditionView;
  theme: EditionThemeId;
  taste?: EditionTasteContext;
  folio?: ReactNode;
  pager?: ReactNode;
  personalizeBanner?: ReactNode;
}) {
  return (
    <div className="ed" data-edition-theme={theme}>
      <Masthead view={view} />
      {folio}
      {personalizeBanner}
      <main>
        {view.front ? <FrontPage front={view.front} sections={view.sections} taste={taste} /> : null}
        {view.sections.map((section) => (
          <SectionBlock key={section.anchor} section={section} taste={taste} />
        ))}
      </main>
      <CaughtUpFooter nextEditionTime={view.nextEditionTime} />
      {pager}
    </div>
  );
}
