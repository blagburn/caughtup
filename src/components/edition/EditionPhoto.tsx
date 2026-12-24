"use client";

import { useEffect, useRef, useState } from "react";
import type { PhotoView } from "@/lib/edition-view";

/*
 * An edition photo from pbs.twimg.com: the large lead figure with its caption,
 * or a small thumbnail at the top of a story card. If the image fails to load
 * (X removed it), the whole slot unmounts, so no broken image or empty box
 * is left behind. A failure that happened before hydration is caught by the
 * complete/naturalWidth check after mount.
 */
export function EditionPhoto({
  photo,
  variant,
  headline,
}: {
  photo: PhotoView;
  variant: "lead" | "thumb";
  headline: string;
}) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  if (failed) return null;

  const isLead = variant === "lead";
  const image = (
    // Plain <img> by spec: the URL comes straight from the payload (pbs.twimg.com only).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imgRef}
      className={isLead ? "ed-photo-img" : "ed-thumb-img"}
      src={photo.url}
      alt={photo.caption || headline}
      loading={isLead ? "eager" : "lazy"}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );

  if (!isLead) return <div className="ed-thumb">{image}</div>;

  return (
    <figure className="ed-photo">
      {image}
      {photo.caption ? (
        <figcaption className="ed-photo-caption">
          {photo.sourceUrl ? (
            <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer">
              {photo.caption}
            </a>
          ) : (
            photo.caption
          )}
        </figcaption>
      ) : null}
    </figure>
  );
}
