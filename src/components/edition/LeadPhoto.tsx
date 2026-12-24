import type { PhotoView } from "@/lib/edition-view";
import { EditionPhoto } from "./EditionPhoto";

/** The lead story's photo. Only rendered when the payload has one; never a placeholder. */
export function LeadPhoto({ photo, headline }: { photo: PhotoView; headline: string }) {
  return <EditionPhoto photo={photo} variant="lead" headline={headline} />;
}
