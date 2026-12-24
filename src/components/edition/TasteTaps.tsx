"use client";

import { useRef, useState } from "react";
import type { Slot } from "@/lib/editions";
import type { VoteAction, VoteValue } from "@/lib/taste/vote-input";

/*
 * "More like this" / "Less like this" under a story (specs/taste-taps.md UI).
 * The first render uses the vote read on the server, so the pressed state is
 * right on first paint and after reload. A tap updates at once and saves; a
 * failed save puts the buttons back and says so in a polite live region.
 * While a save is in flight further taps are ignored.
 */

export interface EditionTasteContext {
  date: string;
  slot: Slot;
  votes: Readonly<Record<string, VoteValue>>;
}

export interface TasteTapsProps {
  date: string;
  slot: Slot;
  storyKey: string;
  initialVote: VoteValue | null;
}

type SaveError = "failed" | "signed_out" | null;

const BUTTONS: ReadonlyArray<{ vote: VoteValue; label: string }> = [
  { vote: "more", label: "More like this" },
  { vote: "less", label: "Less like this" },
];

export function TasteTaps({ date, slot, storyKey, initialVote }: TasteTapsProps) {
  const [vote, setVote] = useState<VoteValue | null>(initialVote);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<SaveError>(null);
  const inFlight = useRef(false);

  async function tap(pressed: VoteValue) {
    if (inFlight.current) return;
    inFlight.current = true;

    const previous = vote;
    const next: VoteValue | null = previous === pressed ? null : pressed;
    const action: VoteAction = next ?? "none";

    setVote(next);
    setBusy(true);
    setSaveError(null);

    let error: SaveError = null;
    try {
      const res = await fetch("/api/votes", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, slot, storyKey, vote: action }),
      });
      if (res.status === 401) error = "signed_out";
      else if (!res.ok) error = "failed";
    } catch {
      error = "failed";
    }

    if (error !== null) setVote(previous);
    setSaveError(error);
    setBusy(false);
    inFlight.current = false;
  }

  return (
    <div className="ed-taste" role="group" aria-label="Your taste for this story">
      <div className="ed-taste-buttons">
        {BUTTONS.map((button) => (
          <button
            key={button.vote}
            type="button"
            className="ed-taste-btn"
            aria-pressed={vote === button.vote}
            aria-busy={busy}
            onClick={() => void tap(button.vote)}
          >
            {button.label}
          </button>
        ))}
      </div>
      <p className="ed-taste-status" aria-live="polite">
        {saveError === "failed" ? "Couldn't save. Try again." : null}
        {saveError === "signed_out" ? (
          <>
            Signed out. <a href="/signin">Sign in again</a>
          </>
        ) : null}
      </p>
    </div>
  );
}
