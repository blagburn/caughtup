import { Fragment } from "react";
import type { SectionView, StoryView } from "@/lib/edition-view";
import { StoryCard } from "./StoryCard";
import type { EditionTasteContext } from "./TasteTaps";

const COLUMNS = 3;

function rowsOf(stories: StoryView[]): StoryView[][] {
  const rows: StoryView[][] = [];
  for (let i = 0; i < stories.length; i += COLUMNS) rows.push(stories.slice(i, i + COLUMNS));
  return rows;
}

/** A non-front section: every story, three to a row, with rules between columns. */
export function SectionBlock({
  section,
  taste,
}: {
  section: SectionView;
  taste?: EditionTasteContext;
}) {
  const count = section.stories.length;
  return (
    <section className="ed-section" id={section.anchor}>
      <div className="ed-section-head">
        <h2 className="ed-section-title">{section.title}</h2>
        <p className="ed-section-count">{`${count} ${count === 1 ? "story" : "stories"}`}</p>
      </div>
      {rowsOf(section.stories).map((row, rowIndex) => (
        <div className="ed-row" key={rowIndex}>
          {row.map((story, index) => (
            <Fragment key={`${index}-${story.key}`}>
              {index > 0 ? <div className="ed-vrule" aria-hidden="true" /> : null}
              <StoryCard story={story} variant="grid" taste={taste} />
            </Fragment>
          ))}
        </div>
      ))}
    </section>
  );
}
