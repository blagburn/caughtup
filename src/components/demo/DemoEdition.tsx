"use client";

import { useState } from "react";
import { DemoBar } from "@/components/demo/DemoBar";
import { Edition } from "@/components/edition/Edition";
import type { EditionThemeId } from "@/lib/edition-themes/types";
import type { EditionView } from "@/lib/edition-view";

/**
 * Public demo shell: demo bar above the real edition chrome, no taste taps or hub folio.
 */
export function DemoEdition({
  view,
  initialTheme,
}: {
  view: EditionView;
  initialTheme: EditionThemeId;
}) {
  const [theme, setTheme] = useState<EditionThemeId>(initialTheme);

  return (
    <>
      <DemoBar theme={theme} onThemeChange={setTheme} />
      <Edition view={view} theme={theme} />
    </>
  );
}