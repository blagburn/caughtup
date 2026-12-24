import Link from "next/link";
import { accountMonogram, signInMethodLabel, type HubUser } from "@/lib/hub/account";
import type { EditionRef } from "@/lib/hub/editions";
import { formatShortDate, slotLabel } from "@/lib/hub/format";

/** Sign out is always a POST form, never a link. */
export function SignOutForm({ className }: { className?: string }) {
  return (
    <form className={className ?? "hub-signout"} method="post" action="/auth/signout">
      <button className="hub-btn hub-btn--signout" type="submit">Sign out</button>
    </form>
  );
}

function editionLabel(ref: EditionRef): string {
  return `${formatShortDate(ref.date)} · ${slotLabel(ref.slot)}`;
}

function sameEdition(a: EditionRef, b: EditionRef): boolean {
  return a.date === b.date && a.slot === b.slot;
}

function menuLinks(latest: EditionRef | null, reading: EditionRef | null) {
  const readingNote = reading && latest && !sameEdition(latest, reading) ? `Reading: ${editionLabel(reading)}` : null;
  return [
    { href: "/", title: "Latest edition", note: latest ? editionLabel(latest) : "The newest issue", extra: readingNote },
    { href: "/archive", title: "Archive", note: "Past morning & evening issues", extra: null },
    { href: "/settings", title: "Settings", note: "Reader preferences & taste taps", extra: null },
  ] as const;
}

/**
 * The ACCOUNT trigger and its popover. Native details/summary, so it opens
 * with no client JavaScript. Every value renders as text. Latest edition
 * names `latest`, the newest edition; `reading`, the edition on screen, gets
 * its own Reading line only when the newest is known and is not it.
 */
export function AccountMenu({
  user,
  latest = null,
  reading = null,
}: {
  user: HubUser;
  latest?: EditionRef | null;
  reading?: EditionRef | null;
}) {
  const email = user.email ?? "";
  const method = signInMethodLabel(user.app_metadata?.provider);
  return (
    <details className="hub-account">
      <summary className="hub-account-trigger">
        <span className="hub-mono" aria-hidden="true">{accountMonogram(email)}</span>
        <span className="hub-account-word">ACCOUNT</span>
        <span className="hub-caret" aria-hidden="true" />
      </summary>
      <div className="hub-account-panel">
        <div className="hub-account-who">
          <p className="hub-kicker">Signed in</p>
          <p className="hub-account-email">{email}</p>
          <p className="hub-account-method">{method}</p>
        </div>
        <ul className="hub-account-links">
          {menuLinks(latest, reading).map((link) => (
            <li key={link.href}>
              <Link className="hub-account-link" href={link.href} prefetch={false}>
                <span className="hub-account-link-title">{link.title}</span>
                <span className="hub-account-link-note">{link.note}</span>
                {link.extra ? <span className="hub-account-link-note">{link.extra}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
        <SignOutForm className="hub-account-signout" />
      </div>
    </details>
  );
}
