import { compareSlots, SLOTS, type Slot } from "@/lib/editions";
import { SECTION_KEYS, type SectionKey } from "@/lib/publish/validate";
import { isStyleMode } from "@/lib/edition-themes/registry";
import {
  READING_THEMES,
  type ReaderConfig,
  type ReaderSectionConfig,
  type ScheduleSlot,
} from "@/lib/reader-config/types";

const MAX_MUTED_TOPICS = 24;
const MAX_TOPIC_LEN = 80;
const MAX_EDITORS_NOTE_LEN = 500;

const HANDLE_PATTERN = /^@[A-Za-z0-9_]{1,15}$/;
const MAX_NEVER_MISS = 32;
const MAX_HANDLES_PER_SECTION = 20;

export interface ReaderConfigIssue {
  path: string;
  message: string;
}

export type ParseReaderConfigResult =
  | { ok: true; value: ReaderConfig }
  | { ok: false; issues: ReaderConfigIssue[] };

function issue(path: string, message: string): ReaderConfigIssue {
  return { path, message };
}

function isSectionKey(value: unknown): value is SectionKey {
  return typeof value === "string" && (SECTION_KEYS as readonly string[]).includes(value);
}

function parseSection(raw: unknown, index: number): ReaderSectionConfig | ReaderConfigIssue[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return [issue(`/sections/${index}`, "expected object")];
  }
  const record = raw as Record<string, unknown>;
  const problems: ReaderConfigIssue[] = [];
  if (!isSectionKey(record.id)) problems.push(issue(`/sections/${index}/id`, "invalid section id"));
  if (typeof record.label !== "string" || record.label.length < 1 || record.label.length > 40) {
    problems.push(issue(`/sections/${index}/label`, "label must be 1–40 characters"));
  }
  if (typeof record.enabled !== "boolean") {
    problems.push(issue(`/sections/${index}/enabled`, "expected boolean"));
  }
  if (
    typeof record.storyCap !== "number" ||
    !Number.isInteger(record.storyCap) ||
    record.storyCap < 3 ||
    record.storyCap > 5
  ) {
    problems.push(issue(`/sections/${index}/storyCap`, "storyCap must be 3–5"));
  }
  if (!Array.isArray(record.xHandles)) {
    problems.push(issue(`/sections/${index}/xHandles`, "expected array"));
  } else if (record.xHandles.length > MAX_HANDLES_PER_SECTION) {
    problems.push(issue(`/sections/${index}/xHandles`, "too many handles"));
  } else {
    for (let i = 0; i < record.xHandles.length; i++) {
      const handle = record.xHandles[i];
      if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) {
        problems.push(issue(`/sections/${index}/xHandles/${i}`, "invalid handle"));
      }
    }
  }
  if (problems.length > 0) return problems;
  return {
    id: record.id as SectionKey,
    label: record.label as string,
    enabled: record.enabled as boolean,
    xHandles: [...new Set(record.xHandles as string[])],
    storyCap: record.storyCap as number,
  };
}

function isIssues(value: unknown): value is ReaderConfigIssue[] {
  return Array.isArray(value) && value.length > 0 && typeof value[0] === "object" && value[0] !== null && "path" in value[0];
}

function parseHandles(path: string, raw: unknown): string[] | ReaderConfigIssue[] {
  if (!Array.isArray(raw)) return [issue(path, "expected array")];
  if (raw.length > MAX_NEVER_MISS) return [issue(path, "too many handles")];
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const handle = raw[i];
    if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) {
      return [issue(`${path}/${i}`, "invalid handle")];
    }
    if (!out.includes(handle)) out.push(handle);
  }
  return out;
}

function parseMutedTopics(raw: unknown): string[] | ReaderConfigIssue[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw === "string") {
    const parts = raw
      .split(/[\n,]+/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return parseMutedTopics(parts);
  }
  if (!Array.isArray(raw)) return [issue("/mutedTopics", "expected array or string")];
  if (raw.length > MAX_MUTED_TOPICS) return [issue("/mutedTopics", "too many topics")];
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const topic = raw[i];
    if (typeof topic !== "string") return [issue(`/mutedTopics/${i}`, "expected string")];
    const trimmed = topic.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_TOPIC_LEN) {
      return [issue(`/mutedTopics/${i}`, "topic must be 1–80 characters")];
    }
    const key = trimmed.toLowerCase();
    if (!out.some((existing) => existing.toLowerCase() === key)) out.push(trimmed);
  }
  return out;
}

function parseEditorsNote(raw: unknown): string | ReaderConfigIssue[] {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return [issue("/editorsNote", "expected string")];
  const trimmed = raw.trim();
  if (trimmed.length > MAX_EDITORS_NOTE_LEN) {
    return [issue("/editorsNote", `must be at most ${MAX_EDITORS_NOTE_LEN} characters`)];
  }
  return trimmed;
}

function normalizeScheduleSlots(raw: unknown): ScheduleSlot[] | ReaderConfigIssue[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 3) {
    return [issue("/scheduleSlots", "scheduleSlots must have 1–3 entries")];
  }
  const slots: ScheduleSlot[] = [];
  for (let i = 0; i < raw.length; i++) {
    const value = raw[i];
    if (typeof value !== "string" || !(SLOTS as readonly string[]).includes(value)) {
      return [issue(`/scheduleSlots/${i}`, "invalid slot")];
    }
    const slot = value as Slot;
    if (!slots.includes(slot)) slots.push(slot);
  }
  slots.sort(compareSlots);
  return slots;
}

/** Strict parser for PUT /api/reader-config and server-side saves. */
export function parseReaderConfigInput(raw: unknown): ParseReaderConfigResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, issues: [issue("", "expected object")] };
  }
  const body = raw as Record<string, unknown>;
  const issues: ReaderConfigIssue[] = [];

  if (!Array.isArray(body.sections) || body.sections.length !== SECTION_KEYS.length) {
    issues.push(issue("/sections", "sections must list every section id once"));
    return { ok: false, issues };
  }

  const sectionsById = new Map<SectionKey, ReaderSectionConfig>();
  for (let i = 0; i < body.sections.length; i++) {
    const parsed = parseSection(body.sections[i], i);
    if (Array.isArray(parsed)) {
      issues.push(...parsed);
      continue;
    }
    if (sectionsById.has(parsed.id)) {
      issues.push(issue(`/sections/${i}/id`, "duplicate section id"));
    } else {
      sectionsById.set(parsed.id, parsed);
    }
  }
  for (const key of SECTION_KEYS) {
    if (!sectionsById.has(key)) issues.push(issue("/sections", `missing section ${key}`));
  }

  let neverMissHandles: string[] = [];
  const neverParsed = parseHandles("/neverMissHandles", body.neverMissHandles);
  if (isIssues(neverParsed)) {
    issues.push(...neverParsed);
  } else {
    neverMissHandles = neverParsed;
  }

  let scheduleSlots: ScheduleSlot[] = [];
  const scheduleParsed = normalizeScheduleSlots(body.scheduleSlots);
  if (isIssues(scheduleParsed)) {
    issues.push(...scheduleParsed);
  } else {
    scheduleSlots = scheduleParsed;
  }

  if (typeof body.timezone !== "string" || body.timezone.trim().length < 1 || body.timezone.length > 64) {
    issues.push(issue("/timezone", "invalid timezone"));
  }

  if (typeof body.styleMode !== "string" || !isStyleMode(body.styleMode)) {
    issues.push(issue("/styleMode", "invalid styleMode"));
  }

  if (
    typeof body.readingTheme !== "string" ||
    !(READING_THEMES as readonly string[]).includes(body.readingTheme)
  ) {
    issues.push(issue("/readingTheme", "invalid readingTheme"));
  }

  let mutedTopics: string[] = [];
  const mutedParsed = parseMutedTopics(body.mutedTopics);
  if (isIssues(mutedParsed)) {
    issues.push(...mutedParsed);
  } else {
    mutedTopics = mutedParsed;
  }

  let editorsNote = "";
  const noteParsed = parseEditorsNote(body.editorsNote);
  if (isIssues(noteParsed)) {
    issues.push(...noteParsed);
  } else {
    editorsNote = noteParsed;
  }

  if (issues.length > 0) return { ok: false, issues };

  return {
    ok: true,
    value: {
      sections: SECTION_KEYS.map((id) => sectionsById.get(id)!),
      neverMissHandles,
      scheduleSlots,
      timezone: (body.timezone as string).trim(),
      styleMode: body.styleMode as ReaderConfig["styleMode"],
      readingTheme: body.readingTheme as ReaderConfig["readingTheme"],
      mutedTopics,
      editorsNote,
    },
  };
}