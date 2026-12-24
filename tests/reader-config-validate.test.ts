import { describe, expect, it } from "vitest";
import { LEGACY_GAZETTE_STYLE_MODE } from "@/lib/edition-themes/types";
import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import { toRunnerConfigPayload } from "@/lib/reader-config/runner-payload";
import { parseReaderConfigInput } from "@/lib/reader-config/validate";
import { validateEditionPayload } from "@/lib/publish/validate";
import { buildValidEdition } from "./publish-fixtures";

describe("parseReaderConfigInput", () => {
  it("accepts the default shape", () => {
    const result = parseReaderConfigInput(DEFAULT_READER_CONFIG);
    expect(result.ok).toBe(true);
  });

  it("rejects storyCap outside 3–5", () => {
    const input = structuredClone(DEFAULT_READER_CONFIG);
    input.sections[0]!.storyCap = 2;
    const result = parseReaderConfigInput(input);
    expect(result.ok).toBe(false);
  });

  it("normalizes schedule slot order", () => {
    const input = { ...DEFAULT_READER_CONFIG, scheduleSlots: ["evening", "morning"] };
    const result = parseReaderConfigInput(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.scheduleSlots).toEqual(["morning", "evening"]);
  });
});

describe("toRunnerConfigPayload", () => {
  it("omits reading theme from runner payload", () => {
    const payload = toRunnerConfigPayload(DEFAULT_READER_CONFIG);
    expect(payload.schemaVersion).toBe(1);
    expect("readingTheme" in payload).toBe(false);
    expect(payload.sections.length).toBe(6);
    expect(payload.mutedTopics).toEqual([]);
    expect(payload.editorsNote).toBe("");
  });
});

describe("mutedTopics and editorsNote", () => {
  it("parses muted topics from newline text and dedupes case-insensitively", () => {
    const input = {
      ...DEFAULT_READER_CONFIG,
      mutedTopics: "politics\nPOLITICS, sports",
    };
    const result = parseReaderConfigInput(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.mutedTopics).toEqual(["politics", "sports"]);
  });

  it("rejects editorsNote longer than 500 characters", () => {
    const input = { ...DEFAULT_READER_CONFIG, editorsNote: "x".repeat(501) };
    const result = parseReaderConfigInput(input);
    expect(result.ok).toBe(false);
  });

  it("accepts legacy gazette style_mode alias", () => {
    const input = { ...DEFAULT_READER_CONFIG, styleMode: LEGACY_GAZETTE_STYLE_MODE as typeof DEFAULT_READER_CONFIG.styleMode };
    const result = parseReaderConfigInput(input);
    expect(result.ok).toBe(true);
  });
});

describe("midday edition slot", () => {
  it("validates midday editions", () => {
    const edition = buildValidEdition({ slot: "midday" });
    const result = validateEditionPayload(edition);
    expect(result.ok).toBe(true);
  });
});