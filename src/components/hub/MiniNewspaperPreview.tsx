import { resolveEditionTheme } from "@/lib/edition-themes/registry";
import type { EditionThemeId, StyleMode } from "@/lib/edition-themes/types";
import type { ReadingTheme } from "@/lib/reader-config/types";

const PREVIEW_DATE = "2026-06-15";

function previewThemeId(styleMode: StyleMode): EditionThemeId {
  return resolveEditionTheme(styleMode, PREVIEW_DATE);
}

export function MiniNewspaperPreview({
  styleMode,
  readingTheme,
}: {
  styleMode: StyleMode;
  readingTheme: ReadingTheme;
}) {
  const themeId = previewThemeId(styleMode);
  return (
    <div
      className="hub-onb-preview-wrap"
      data-reading-theme={readingTheme === "system" ? undefined : readingTheme}
    >
      <div className="ed hub-onb-preview" data-edition-theme={themeId} aria-hidden>
        <div className="hub-onb-preview__mast">
          <span className="hub-onb-preview__date">Sun · Morning</span>
          <span className="hub-onb-preview__logo">caughtUp</span>
          <span className="hub-onb-preview__meta">Edition</span>
        </div>
        <div className="hub-onb-preview__rule" />
        <div className="hub-onb-preview__lead">
          <span className="hub-onb-preview__kicker">Front page</span>
          <span className="hub-onb-preview__headline">Your headlines, your pace</span>
          <span className="hub-onb-preview__deck">A calm read built from the voices you trust.</span>
        </div>
        <div className="hub-onb-preview__cols">
          <span />
          <span />
        </div>
      </div>
      <p className="hub-note hub-onb-preview__caption">Live preview — newspaper theme applies when you open editions.</p>
    </div>
  );
}