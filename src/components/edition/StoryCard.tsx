import type { StoryView } from "@/lib/edition-view";
import { EditionPhoto } from "./EditionPhoto";
import { Sources } from "./Sources";
import { TasteTaps, type EditionTasteContext } from "./TasteTaps";

export type StoryVariant = "lead" | "side" | "grid";

export function StoryCard({
  story,
  variant,
  taste,
}: {
  story: StoryView;
  variant: StoryVariant;
  taste?: EditionTasteContext;
}) {
  const Headline = variant === "lead" ? "h2" : "h3";
  return (
    <article className={`ed-story ed-story--${variant}`}>
      {variant !== "lead" && story.photo ? (
        <EditionPhoto photo={story.photo} variant="thumb" headline={story.headline} />
      ) : null}
      {story.kicker ? <p className="ed-kicker">{story.kicker}</p> : null}
      <Headline className="ed-headline">{story.headline}</Headline>
      {story.summary ? <p className="ed-summary">{story.summary}</p> : null}
      {story.newSince ? (
        <p className="ed-note ed-note--new">
          <span className="ed-note-label">New since last edition</span>
          <span className="ed-note-text">{story.newSince}</span>
        </p>
      ) : null}
      {story.why ? (
        <p className="ed-note">
          <span className="ed-note-label">For you</span>
          <span className="ed-note-text">{story.why}</span>
        </p>
      ) : null}
      <Sources sources={story.sources} />
      {taste && story.hasPayloadKey ? (
        <TasteTaps
          date={taste.date}
          slot={taste.slot}
          storyKey={story.key}
          initialVote={Object.hasOwn(taste.votes, story.key) ? (taste.votes[story.key] ?? null) : null}
        />
      ) : null}
    </article>
  );
}
