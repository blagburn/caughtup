"use client";

import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";

const DISMISS_KEY = "caughtup-personalize-banner-dismissed";

function subscribe(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function PersonalizeSetupBanner({ show }: { show: boolean }) {
  const dismissed = useSyncExternalStore(subscribe, readDismissed, () => false);

  const onDismiss = useCallback(() => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
    window.dispatchEvent(new Event("storage"));
  }, []);

  if (!show || dismissed) return null;

  return (
    <aside className="hub-setup-banner" role="status">
      <p className="hub-setup-banner__text">
        <span className="hub-setup-banner__label">Setup</span>
        Personalize your edition — sections, schedule, and newspaper look.
      </p>
      <div className="hub-setup-banner__actions">
        <Link className="hub-btn hub-btn--solid hub-btn--small" href="/onboarding">
          Personalize your edition
        </Link>
        <button className="hub-btn hub-btn--small" type="button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </aside>
  );
}

/** Clears dismiss flag when reader finishes onboarding (optional). */
export function clearPersonalizeBannerDismiss(): void {
  try {
    localStorage.removeItem(DISMISS_KEY);
  } catch {
    // ignore
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("storage"));
  }
}