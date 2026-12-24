import Link from "next/link";
import type { EditionView } from "@/lib/edition-view";

/**
 * The masthead and its double rule. `label` replaces the slot on hub pages
 * (for example "Archive"). The wordmark links home.
 */
export function Masthead({ view, label }: { view: EditionView; label?: string }) {
  const { dateLong, dateShort, nextEditionTime } = view;
  const tag = label ?? view.slotLabel;
  const sep = tag ? " · " : "";
  return (
    <header className="ed-mast">
      <div className="ed-mast-row">
        <p className="ed-mast-date">{dateLong}</p>
        <h1 className="ed-logo">
          <Link className="ed-logo-link" href="/" prefetch={false}>
            caughtUp
          </Link>
        </h1>
        <p className="ed-mast-meta">
          {tag ? <span className="ed-mast-slot">{tag}</span> : null}
          {nextEditionTime ? (
            <span className="ed-desk">{`${sep}Next ${nextEditionTime}`}</span>
          ) : null}
          {dateShort ? <span className="ed-phone">{`${sep}${dateShort}`}</span> : null}
        </p>
      </div>
      <div className="ed-rule3" aria-hidden="true" />
    </header>
  );
}
