import type { SectionView } from "@/lib/edition-view";
import { InsideThisEdition } from "./InsideThisEdition";
import { LeadPhoto } from "./LeadPhoto";
import { StoryCard } from "./StoryCard";
import type { EditionTasteContext } from "./TasteTaps";

export function FrontPage({
  front,
  sections,
  taste,
}: {
  front: SectionView;
  sections: SectionView[];
  taste?: EditionTasteContext;
}) {
  const [lead, ...rest] = front.stories;
  if (!lead) return null;

  return (
    <section className="ed-front" aria-label={front.title}>
      <div className="ed-front-main">
        <div className="ed-front-lead">
          {lead.photo ? <LeadPhoto photo={lead.photo} headline={lead.headline} /> : null}
          <StoryCard story={lead} variant="lead" taste={taste} />
        </div>
        <InsideThisEdition sections={sections} />
      </div>
      {rest.length > 0 ? (
        <div className="ed-front-side">
          {rest.map((story, index) => (
            <StoryCard key={`${index}-${story.key}`} story={story} variant="side" taste={taste} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
