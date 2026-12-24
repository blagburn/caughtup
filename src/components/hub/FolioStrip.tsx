import Link from "next/link";
import { editionHref, type EditionRef } from "@/lib/hub/editions";
import type { HubUser } from "@/lib/hub/account";
import { formatShortDate, slotLabel } from "@/lib/hub/format";
import { AccountMenu } from "./AccountMenu";

/**
 * The strip under the masthead rule: ARCHIVE and a previous-issue hop on an
 * edition, LATEST EDITION and ARCHIVE elsewhere, and the account menu.
 */
export function FolioStrip({
  user,
  page,
  previous,
  current = null,
  latest = null,
}: {
  user: HubUser;
  page: "edition" | "archive" | "settings";
  previous: EditionRef | null;
  current?: EditionRef | null;
  latest?: EditionRef | null;
}) {
  const previousHref = page === "edition" && previous ? editionHref(previous) : null;
  return (
    <nav className="hub-folio" aria-label="caughtUp">
      <div className="hub-folio-left">
        {page === "edition" ? null : (
          <Link className="hub-folio-link" href="/" prefetch={false}>
            ← LATEST EDITION
          </Link>
        )}
        <Link
          className="hub-folio-link hub-folio-archive"
          href="/archive"
          prefetch={false}
          aria-current={page === "archive" ? "page" : undefined}
        >
          ARCHIVE
        </Link>
        {previousHref && previous ? (
          <Link className="hub-folio-hop" href={previousHref} prefetch={false}>
            {`← ${formatShortDate(previous.date)} · ${slotLabel(previous.slot)}`}
          </Link>
        ) : null}
      </div>
      <AccountMenu user={user} latest={latest} reading={page === "edition" ? current : null} />
    </nav>
  );
}
