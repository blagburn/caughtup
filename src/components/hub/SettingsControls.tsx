"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

/*
 * Recent taste taps with Remove, and Reset all with an inline confirm step
 * (specs/hub-settings.md "Settings client controls"). Rendering never sends a
 * request.
 */

export type ResetConfirmState = "idle" | "confirming";

export interface SettingsRecentTap {
  id: string;
  headline: string;
  vote?: "more" | "less";
  meta?: string;
}

export function resetConfirmReducer(
  state: ResetConfirmState,
  action: "request" | "cancel",
): ResetConfirmState {
  if (action === "request") return "confirming";
  if (action === "cancel") return "idle";
  return state;
}

async function sendDelete(body: { id: string } | { all: true }, fetchImpl: typeof fetch) {
  try {
    const res = await fetchImpl("/api/votes", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    return { ok: res.status === 200 };
  } catch {
    return { ok: false };
  }
}

export function removeTasteTap(id: string, fetchImpl: typeof fetch): Promise<{ ok: boolean }> {
  return sendDelete({ id }, fetchImpl);
}

export function resetTasteTaps(fetchImpl: typeof fetch): Promise<{ ok: boolean }> {
  return sendDelete({ all: true }, fetchImpl);
}

export interface ResetPressResult {
  state: ResetConfirmState;
  sent: boolean;
  ok: boolean;
}

/**
 * One press of the reset button. From `idle` it only asks for confirmation;
 * from `confirming` it sends the reset. The only caller of resetTasteTaps.
 */
export async function pressReset(
  state: ResetConfirmState,
  fetchImpl: typeof fetch,
): Promise<ResetPressResult> {
  if (state === "idle") {
    return { state: resetConfirmReducer(state, "request"), sent: false, ok: true };
  }
  const result = await resetTasteTaps(fetchImpl);
  return {
    state: result.ok ? resetConfirmReducer(state, "cancel") : state,
    sent: true,
    ok: result.ok,
  };
}

const REMOVE_FAILED = "Could not remove that tap.";
const RESET_FAILED = "Could not reset taste taps.";

export function SettingsControls({
  recent,
  initialConfirmState = "idle",
  initialError,
}: {
  recent: readonly SettingsRecentTap[];
  initialConfirmState?: ResetConfirmState;
  initialError?: "remove" | "reset";
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<ResetConfirmState>(initialConfirmState);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<"remove" | "reset" | null>(initialError ?? null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function remove(id: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await removeTasteTap(id, fetch);
      if (!result.ok) {
        setError("remove");
        return;
      }
      setHidden((current) => new Set(current).add(id));
      router.refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function press() {
    if (busyRef.current) return;
    const sending = confirm === "confirming";
    if (sending) {
      busyRef.current = true;
      setBusy(true);
      setError(null);
    }
    try {
      const result = await pressReset(confirm, fetch);
      setConfirm(result.state);
      if (!result.sent) return;
      if (!result.ok) {
        setError("reset");
        return;
      }
      setHidden(new Set(recent.map((tap) => tap.id)));
      router.refresh();
    } finally {
      if (sending) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  const visible = recent.filter((tap) => !hidden.has(tap.id));

  return (
    <div className="hub-controls">
      <p className="hub-label">Recent taps</p>
      {visible.length === 0 ? (
        <p className="hub-note">No taps in the last 30 days.</p>
      ) : (
        <ul className="hub-taps">
          {visible.map((tap) => (
            <li key={tap.id} className="hub-tap" data-vote-id={tap.id}>
              {tap.vote ? (
                <span className={`hub-badge hub-badge--${tap.vote}`}>
                  {tap.vote === "more" ? "More" : "Less"}
                </span>
              ) : null}
              <span className="hub-tap-text">
                <span className="hub-tap-headline">{tap.headline}</span>
                {tap.meta ? <span className="hub-tap-meta">{tap.meta}</span> : null}
              </span>
              <button
                type="button"
                className="hub-btn hub-btn--small"
                data-remove-vote-id={tap.id}
                disabled={busy}
                onClick={() => void remove(tap.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="hub-reset">
        <p className="hub-note">
          Resetting deletes every saved tap, so future editions start from a neutral baseline.
        </p>
        {confirm === "confirming" ? (
          <div className="hub-reset-confirm" role="group" aria-label="Confirm reset">
            <button
              type="button"
              className="hub-btn hub-btn--danger"
              disabled={busy}
              onClick={() => void press()}
            >
              Confirm reset
            </button>
            <button
              type="button"
              className="hub-btn"
              onClick={() => setConfirm(resetConfirmReducer(confirm, "cancel"))}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="hub-btn hub-btn--danger"
            disabled={busy}
            onClick={() => void press()}
          >
            Reset all taste taps
          </button>
        )}
      </div>
      <p className="hub-error" role="status" aria-live="polite">
        {error === "remove" ? REMOVE_FAILED : error === "reset" ? RESET_FAILED : null}
      </p>
    </div>
  );
}
