import type { Metadata } from "next";
import { DemoEdition } from "@/components/demo/DemoEdition";
import { DEMO_EDITION_PAYLOAD } from "@/lib/demo/demo-edition";
import { parseDemoThemeParam } from "@/lib/demo/theme-param";
import { toEditionView } from "@/lib/edition-view";
import "@/app/edition.css";
import "@/app/edition-themes.css";

const DEMO_TITLE = "caughtUp — Live Demo Edition";
const DEMO_DESCRIPTION =
  "Try caughtUp with a static sample newspaper: merged stories, four themes, and a clear finish line — no account required.";

export const metadata: Metadata = {
  title: DEMO_TITLE,
  description: DEMO_DESCRIPTION,
  openGraph: {
    title: DEMO_TITLE,
    description: DEMO_DESCRIPTION,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: DEMO_TITLE,
    description: DEMO_DESCRIPTION,
  },
};

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string | string[] }>;
}) {
  const params = await searchParams;
  const theme = parseDemoThemeParam(params.theme);

  const view = toEditionView(DEMO_EDITION_PAYLOAD, {
    date: "2026-12-20",
    slot: "evening",
  });

  return (
    <div className="container" style={{ paddingTop: "24px" }}>
      <DemoEdition key={theme} view={view} initialTheme={theme} />
    </div>
  );
}