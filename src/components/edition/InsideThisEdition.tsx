import type { SectionView } from "@/lib/edition-view";

/** One row per non-empty section: its label and first headline, linking to the section. */
export function InsideThisEdition({ sections }: { sections: SectionView[] }) {
  if (sections.length === 0) return null;
  return (
    <nav className="ed-inside" aria-label="Inside this edition">
      <p className="ed-inside-label">Inside this edition</p>
      <ul className="ed-inside-list">
        {sections.map((section) => (
          <li key={section.anchor}>
            <a href={`#${section.anchor}`} className="ed-inside-row">
              <span className="ed-inside-section">{section.title}</span>
              <span className="ed-inside-headline">{section.stories[0]?.headline}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
