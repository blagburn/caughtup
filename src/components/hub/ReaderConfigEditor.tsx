"use client";

import { useCallback, useMemo, useState } from "react";
import { HubTimingBadge } from "@/components/hub/HubTimingBadge";
import { NewspaperThemePicker } from "@/components/hub/NewspaperThemePicker";
import { assembleReaderConfig } from "@/lib/reader-config/assemble";
import { applyReadingTheme } from "@/lib/reader-config/reading-theme";
import { saveReaderConfig } from "@/lib/reader-config/save-config";
import { isReaderConfigDirty } from "@/lib/reader-config/snapshot";
import { linesFromText, linesToText } from "@/lib/reader-config/text";
import { SCHEDULE_SLOTS, type ReaderConfig, type ReaderSectionConfig } from "@/lib/reader-config/types";

const READING_THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function BlockHead({
  title,
  aside,
  timing,
}: {
  title: string;
  aside: string;
  timing?: "immediate" | "next-edition";
}) {
  return (
    <div className="hub-block-head">
      <div className="hub-block-head__titles">
        <h3 className="hub-block-title">{title}</h3>
        <p className="hub-block-aside">{aside}</p>
      </div>
      {timing ? <HubTimingBadge timing={timing} /> : null}
    </div>
  );
}

export function ReaderConfigEditor({ initial }: { initial: ReaderConfig }) {
  const [saved, setSaved] = useState<ReaderConfig>(initial);
  const [config, setConfig] = useState<ReaderConfig>(initial);
  const [neverMissText, setNeverMissText] = useState(linesToText(initial.neverMissHandles));
  const [mutedTopicsText, setMutedTopicsText] = useState(linesToText(initial.mutedTopics));
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft = useMemo(
    () => assembleReaderConfig(config, neverMissText, mutedTopicsText),
    [config, neverMissText, mutedTopicsText],
  );

  const dirty = useMemo(() => isReaderConfigDirty(saved, draft), [saved, draft]);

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

  function resetDraft() {
    setConfig(saved);
    setNeverMissText(linesToText(saved.neverMissHandles));
    setMutedTopicsText(linesToText(saved.mutedTopics));
    setMessage(null);
    setError(null);
    applyReadingTheme(saved.readingTheme);
  }

  async function onSave() {
    setSaving(true);
    setMessage(null);
    setError(null);
    const result = await saveReaderConfig(draft);
    setSaving(false);
    if (!result.ok) {
      setError("Save failed. Check your values and try again.");
      return;
    }
    setSaved(result.config);
    setConfig(result.config);
    setNeverMissText(linesToText(result.config.neverMissHandles));
    setMutedTopicsText(linesToText(result.config.mutedTopics));
    applyReadingTheme(result.config.readingTheme);
    setMessage("Saved.");
  }

  return (
    <div className="hub-reader-config">
      <section className="hub-block" id="reader-sections">
        <BlockHead
          title="Sections & sources"
          aside="Runner picks enabled sections"
          timing="next-edition"
        />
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
              <label className="hub-label">
                Story cap
                <select
                  value={section.storyCap}
                  onChange={(event) => updateSection(index, { storyCap: Number(event.target.value) })}
                >
                  {[3, 4, 5].map((cap) => (
                    <option key={cap} value={cap}>
                      {cap}
                    </option>
                  ))}
                </select>
              </label>
              <label className="hub-rc-handles">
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
      </section>

      <section className="hub-block" id="never-miss">
        <BlockHead title="Never miss" aside="Always watch these handles" timing="next-edition" />
        <textarea
          className="hub-rc-never"
          rows={3}
          value={neverMissText}
          onChange={(event) => setNeverMissText(event.target.value)}
          placeholder="@handle-one"
        />
      </section>

      <section className="hub-block" id="reader-personalization">
        <BlockHead
          title="Personalization"
          aside="Optional hints for the edition runner"
          timing="next-edition"
        />
        <label className="hub-label hub-rc-note">
          Muted topics
          <span className="hub-rc-hint">Keywords or topics to skip (one per line)</span>
          <textarea
            rows={3}
            value={mutedTopicsText}
            onChange={(event) => setMutedTopicsText(event.target.value)}
            placeholder="crypto drama"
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
            placeholder="Keep summaries punchy; favor primary sources."
          />
        </label>
      </section>

      <section className="hub-block" id="reader-schedule">
        <BlockHead title="Schedule & timezone" aside="1–3 editions per day" timing="next-edition" />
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

      <section className="hub-block" id="reader-style">
        <BlockHead title="Newspaper theme" aside="How editions look on screen" timing="immediate" />
        <NewspaperThemePicker
          value={config.styleMode}
          onChange={(styleMode) => setConfig((prev) => ({ ...prev, styleMode }))}
        />
        <div className="hub-block-head hub-block-head--compact">
          <span className="hub-label">Reading theme</span>
          <HubTimingBadge timing="immediate" />
        </div>
        <label className="hub-label">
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
      </section>

      <div className="hub-rc-actions">
        <button
          className="hub-btn hub-btn--solid"
          type="button"
          disabled={saving || !dirty}
          onClick={() => void onSave()}
        >
          {saving ? "Saving…" : "Save reader settings"}
        </button>
        {message ? <p className="hub-note hub-rc-ok">{message}</p> : null}
        {error ? <p className="hub-error">{error}</p> : null}
      </div>

      {dirty ? (
        <div className="hub-rc-savebar" role="region" aria-label="Unsaved reader settings">
          <p className="hub-rc-savebar__status">Unsaved changes</p>
          <div className="hub-rc-savebar__actions">
            <button className="hub-btn hub-btn--small" type="button" onClick={resetDraft} disabled={saving}>
              Discard
            </button>
            <button
              className="hub-btn hub-btn--solid hub-btn--small"
              type="button"
              disabled={saving}
              onClick={() => void onSave()}
            >
              {saving ? "Saving…" : "Save reader settings"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}