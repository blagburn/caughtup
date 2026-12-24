"use client";

import { useSyncExternalStore } from "react";

export interface SettingsRailItem {
  id: string;
  title: string;
  short: string;
}

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentHash(): string {
  return window.location.hash.slice(1);
}

function serverHash(): string {
  return "";
}

/**
 * The ON THIS PAGE rail. The active item carries aria-current="page": the
 * block named by the URL hash on load, after a click and on every
 * hashchange, or the first block when the hash names none.
 */
export function SettingsRail({ items }: { items: readonly SettingsRailItem[] }) {
  const hash = useSyncExternalStore(subscribeToHash, currentHash, serverHash);
  const active = items.some((item) => item.id === hash) ? hash : (items[0]?.id ?? "");
  return (
    <nav className="hub-toc" aria-label="On this page">
      <p className="hub-label">ON THIS PAGE</p>
      <ul className="hub-toc-list">
        {items.map((item) => (
          <li key={item.id}>
            <a
              className="hub-toc-link"
              href={`#${item.id}`}
              aria-current={item.id === active ? "page" : undefined}
            >
              <span className="hub-toc-full">{item.title}</span>
              <span className="hub-toc-short">{item.short}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
