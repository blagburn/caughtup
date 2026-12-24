"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { MiniNewspaperPreview } from "@/components/hub/MiniNewspaperPreview";
import { NewspaperThemePicker } from "@/components/hub/NewspaperThemePicker";
import { clearPersonalizeBannerDismiss } from "@/components/hub/PersonalizeSetupBanner";
import { applyReadingTheme } from "@/lib/reader-config/reading-theme";
import { saveReaderConfig } from "@/lib/reader-config/save-config";
import { applyStarterExamples } from "@/lib/reader-config/starter-examples";
import { linesFromText, linesToText } from "@/lib/reader-config/text";
import { SCHEDULE_SLOTS, type ReaderConfig, type ReaderSectionConfig } from "@/lib/reader-config/types";

const READING_THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

const STEP_LABELS = ["Sections & sources", "Voice & schedule", "Newspaper look"] as const;

export function OnboardingWizard({ initial }: { initial: ReaderConfig }) {
  const [step, setStep] = useState(0);
  const [config, setConfig] = useState<ReaderConfig>(initial);
  const [neverMissText, setNeverMissText] = useState(linesToText(initial.neverMissHandles));
  const [mutedTopicsText, setMutedTopicsText] = useState(linesToText(initial.mutedTopics));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const updateSection = useCallback((index: number, patch: Partial<ReaderSectionConfig>) => {
    setConfig((prev) => ({
      ...prev,
      sections: prev.sections.map((section, i) => (i === index ? { ...section, ...patch } : section)),
    }));
  }, []);

  const toggleSlot = useCallback((slot: ReaderConfig["scheduleSlots"][number]) => {
    setConfig((prev) => {
      const has = prev.scheduleSlots.includes(slot);
      let scheduleSlots = has
        ? prev.scheduleSlots.filter((value) => value !== slot)
        : [...prev.scheduleSlots, slot];
      scheduleSlots = [...scheduleSlots].sort(
        (a, b) => SCHEDULE_SLOTS.indexOf(a) - SCHEDULE_SLOTS.indexOf(b),
      );
      if (scheduleSlots.length === 0) scheduleSlots = [slot];
      return { ...prev, scheduleSlots };
    });
  }, []);

  function fillStarters() {
    const withHandles = applyStarterExamples(config);
    setConfig(withHandles);
    setNeverMissText(linesToText(withHandles.neverMissHandles));
  }

  async function finish() {
    setSaving(true);
    setError(null);
    const payload: ReaderConfig = {
      ...config,
      neverMissHandles: linesFromText(neverMissText),
      mutedTopics: linesFromText(mutedTopicsText),
    };
    const result = await saveReaderConfig(payload);
    setSaving(false);
    if (!result.ok) {
      setError("Could not save your settings. Check your values and try again.");
      return;
    }
    setConfig(result.config);
    applyReadingTheme(result.config.readingTheme);
    clearPersonalizeBannerDismiss();
    setDone(true);
  }

  if (done) {
    return (
      <div className="hub-onb-done">
        <h2 className="hub-onb-done__title">You&apos;re set</h2>
        <p className="hub-note">Reader settings are saved. Your reading theme is applied now; source and schedule changes shape the next editions.</p>
        <div className="hub-onb-done__links">
          <Link className="hub-btn hub-btn--solid" href="/">
            Latest edition
          </Link>
          <Link className="hub-btn" href="/settings">
            Settings
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="hub-onb">
      <ol className="hub-onb-steps" aria-label="Setup progress">
        {STEP_LABELS.map((label, index) => (
          <li
            key={label}
            className={`hub-onb-steps__item${index === step ? " hub-onb-steps__item--on" : ""}${index < step ? " hub-onb-steps__item--past" : ""}`}
          >
            <span className="hub-onb-steps__num">{index + 1}</span>
            <span className="hub-onb-steps__label">{label}</span>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <section className="hub-onb-panel">
          <h2 className="hub-onb-panel__title">Sections &amp; sources</h2>
          <p className="hub-note hub-onb-panel__lead">Choose which sections run and which X handles feed each one.</p>
          <p className="hub-onb-actions">
            <button className="hub-btn hub-btn--small" type="button" onClick={fillStarters}>
              Fill starter examples
            </button>
          </p>
          <ul className="hub-rc-sec-list">
            {config.sections.map((section, index) => (
              <li key={section.id} className="hub-rc-sec">
                <label className="hub-rc-check">
                  <input
                    type="checkbox"
                    checked={section.enabled}
                    onChange={(event) => updateSection(index, { enabled: event.target.checked })}
                  />
                  <span>{section.label}</span>
                </label>
                <label className="hub-rc-handles hub-label">
                  X handles (one per line)
                  <textarea
                    rows={2}
                    value={linesToText(section.xHandles)}
                    onChange={(event) =>
                      updateSection(index, { xHandles: linesFromText(event.target.value) })
                    }
                  />
                </label>
              </li>
            ))}
          </ul>
          <label className="hub-label">
            Never-miss handles
            <textarea
              className="hub-rc-never"
              rows={2}
              value={neverMissText}
              onChange={(event) => setNeverMissText(event.target.value)}
              placeholder="@must_read"
            />
          </label>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="hub-onb-panel">
          <h2 className="hub-onb-panel__title">Voice &amp; schedule</h2>
          <p className="hub-note hub-onb-panel__lead">Optional hints for the runner, plus when editions land in your day.</p>
          <label className="hub-label hub-rc-note">
            Muted topics
            <span className="hub-rc-hint">Keywords or topics to skip (one per line)</span>
            <textarea
              rows={3}
              value={mutedTopicsText}
              onChange={(event) => setMutedTopicsText(event.target.value)}
              placeholder="traffic delays"
            />
          </label>
          <label className="hub-label hub-rc-note">
            Editor&apos;s note
            <span className="hub-rc-hint">Short voice or depth note for summaries</span>
            <textarea
              rows={3}
              maxLength={500}
              value={config.editorsNote}
              onChange={(event) => setConfig((prev) => ({ ...prev, editorsNote: event.target.value }))}
            />
          </label>
          <div className="hub-rc-slots">
            {SCHEDULE_SLOTS.map((slot) => (
              <label key={slot} className="hub-rc-check">
                <input
                  type="checkbox"
                  checked={config.scheduleSlots.includes(slot)}
                  onChange={() => toggleSlot(slot)}
                />
                <span>{slot.charAt(0).toUpperCase() + slot.slice(1)}</span>
              </label>
            ))}
          </div>
          <label className="hub-label hub-rc-tz">
            Timezone
            <input
              type="text"
              value={config.timezone}
              onChange={(event) => setConfig((prev) => ({ ...prev, timezone: event.target.value }))}
            />
          </label>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="hub-onb-panel">
          <h2 className="hub-onb-panel__title">Newspaper look</h2>
          <p className="hub-note hub-onb-panel__lead">Pick a visual theme and how the app appears while you read.</p>
          <NewspaperThemePicker
            value={config.styleMode}
            onChange={(styleMode) => setConfig((prev) => ({ ...prev, styleMode }))}
          />
          <label className="hub-label">
            Reading theme
            <select
              value={config.readingTheme}
              onChange={(event) => {
                const readingTheme = event.target.value as ReaderConfig["readingTheme"];
                setConfig((prev) => ({ ...prev, readingTheme }));
                applyReadingTheme(readingTheme);
              }}
            >
              {READING_THEME_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <MiniNewspaperPreview styleMode={config.styleMode} readingTheme={config.readingTheme} />
        </section>
      ) : null}

      {error ? <p className="hub-error">{error}</p> : null}

      <div className="hub-onb-nav">
        {step > 0 ? (
          <button className="hub-btn" type="button" onClick={() => setStep((value) => value - 1)}>
            Back
          </button>
        ) : (
          <span />
        )}
        {step < 2 ? (
          <button className="hub-btn hub-btn--solid" type="button" onClick={() => setStep((value) => value + 1)}>
            Continue
          </button>
        ) : (
          <button
            className="hub-btn hub-btn--solid"
            type="button"
            disabled={saving}
            onClick={() => void finish()}
          >
            {saving ? "Saving…" : "Finish setup"}
          </button>
        )}
      </div>
    </div>
  );
}