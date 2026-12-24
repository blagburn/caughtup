import Link from "next/link";
import { editionHref, type EditionRef } from "@/lib/hub/editions";
import { formatCentralTime } from "@/lib/hub/format";

/**
 * Previous / All editions / Next under the caught-up footer. With no later
 * edition yet, the Next slot shows this edition's own next time, unlinked.
 */
export function EditionPager({
  previous,
  next,
  nextEditionAt,
}: {
  previous: EditionRef | null;
  next: EditionRef | null;
  nextEditionAt: string | null;
}) {
  const previousHref = previous ? editionHref(previous) : null;
  const nextHref = next ? editionHref(next) : null;
  const nextTime = nextHref ? null : formatCentralTime(nextEditionAt);
  return (
    <nav className="hub-pager" aria-label="Editions">
      <span className="hub-pager-prev">
        {previousHref ? (
          <Link className="hub-pager-link" href={previousHref} prefetch={false}>‹ Previous</Link>
        ) : null}
      </span>
      <Link className="hub-pager-link hub-pager-all" href="/archive" prefetch={false}>All editions</Link>
      <span className="hub-pager-next">
        {nextHref ? (
          <Link className="hub-pager-link" href={nextHref} prefetch={false}>Next ›</Link>
        ) : nextTime ? (
          <span className="hub-pager-pending">{`Next edition at ${nextTime}`}</span>
        ) : null}
      </span>
    </nav>
  );
}
