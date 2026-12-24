import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type { Slot } from "@/lib/editions";
import type { EditionStyle } from "@/lib/publish/style";
import editionSchema from "@/lib/publish/edition.schema.json";
import { isAllowedPhotoUrl } from "@/lib/photo-url";

/*
 * Edition payload validation (spec A.5 and A.6): the committed JSON Schema
 * (Ajv 2020-12, strict, all errors) plus the extra rules the schema cannot
 * express. Issues carry only a JSON Pointer and a fixed message; submitted
 * values and unknown property names are never echoed back.
 */

export const SECTION_KEYS = [
  "front",
  "ai",
  "baseball",
  "faith",
  "markets",
  "people",
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const MAX_VALIDATION_ISSUES = 20;

export interface ValidatedSource {
  href: string;
  handle: string;
  title: string;
  postedAt: string;
}

export interface ValidatedPhoto {
  url: string;
  caption: string;
  sourceUrl: string;
}

export interface ValidatedStory {
  key: string;
  kicker?: string;
  headline: string;
  summary: string;
  why: string;
  newSince?: string;
  photo?: ValidatedPhoto;
  sources: ValidatedSource[];
}

export interface ValidatedSection {
  key: SectionKey;
  title: string;
  stories: ValidatedStory[];
}

export interface ValidatedEditionInput {
  schemaVersion: 1;
  date: string;
  slot: Slot;
  publishedAt: string;
  nextEditionAt: string;
  style?: EditionStyle;
  readsUsed?: number;
  sections: ValidatedSection[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: ValidatedEditionInput }
  | { ok: false; issues: ValidationIssue[] };

let compiled: ValidateFunction | null = null;

function schemaValidator(): ValidateFunction {
  if (compiled === null) {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    addFormats(ajv);
    compiled = ajv.compile(editionSchema);
  }
  return compiled;
}

function schemaIssue(err: ErrorObject): ValidationIssue {
  const path =
    err.keyword === "required"
      ? `${err.instancePath}/${String(err.params.missingProperty)}`
      : err.instancePath;
  return { path, message: err.message ?? "Invalid value" };
}

// ---------------------------------------------------------------------------
// Extra rules (spec A.6). They read the raw input defensively, since they run
// even when the schema check failed, and only follow schema-known fields.
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Index-preserving: entries that are not objects are skipped, not removed. */
function indexedRecords(value: unknown): Array<[number, Json]> {
  if (!Array.isArray(value)) return [];
  const out: Array<[number, Json]> = [];
  value.forEach((item, index) => {
    if (isRecord(item)) out.push([index, item]);
  });
  return out;
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isCalendarDate(value: string): boolean {
  const match = DATE_SHAPE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const monthDays = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= monthDays[month - 1]!;
}

/**
 * ASCII RFC 3339 date-time: uppercase T and Z only, no leap second, year
 * 0001+. Narrower than ajv-formats' date-time, which also accepts :60, year
 * 0000 and any whitespace separator (which Postgres or Date.parse reject).
 */
const TIMESTAMP_SHAPE =
  /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function isStrictTimestamp(value: string): boolean {
  const match = TIMESTAMP_SHAPE.exec(value);
  return (
    match !== null &&
    Number(match[1]) >= 1 &&
    Number(match[2]) <= 59 &&
    Number.isFinite(Date.parse(value))
  );
}

const STATUS_URL_SHAPE = /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d+$/;
const STATUS_URL_PARTS = /^https:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]+)\/status\/(\d+)$/;
const STATUS_HOSTS: ReadonlySet<string> = new Set(["x.com", "twitter.com"]);

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isAllowedStatusUrl(value: string): boolean {
  if (!STATUS_URL_SHAPE.test(value)) return false;
  const url = parseUrl(value);
  return (
    url !== null &&
    url.protocol === "https:" &&
    STATUS_HOSTS.has(url.hostname) &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    url.search === "" &&
    url.hash === ""
  );
}

/**
 * The post a status URL names, as "handle/id" with the handle lowercased, so
 * x.com and twitter.com links to the same post compare equal. Null unless the
 * URL is an allowed status URL.
 */
function statusPostKey(value: unknown): string | null {
  if (typeof value !== "string" || !isAllowedStatusUrl(value)) return null;
  const match = STATUS_URL_PARTS.exec(value);
  return match ? `${match[1]!.toLowerCase()}/${match[2]}` : null;
}

/**
 * C0 controls except \n, DEL, C1 controls, U+2028/U+2029, and bidi
 * embedding/override/isolate controls.
 */
const FORBIDDEN_TEXT =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

const MESSAGES = {
  date: "must be a real calendar date",
  nextEditionAt: "must be after publishedAt",
  duplicateSection: "must be unique within the edition",
  duplicateStory: "must be unique across the edition",
  photoUrl: "must be an https://pbs.twimg.com/ image URL",
  statusUrl: "must be an https://x.com or https://twitter.com status URL",
  photoSource: "must match one of the story's source URLs",
  controlChars: "must not contain control, line separator, or bidi characters",
  wellFormed: "must be well-formed Unicode (no lone surrogates)",
  timestamp: "must be an RFC 3339 date-time (YYYY-MM-DDTHH:MM:SS[.frac]Z or +HH:MM)",
} as const;

/** Schema-known string fields at each level; unknown keys are never walked. */
const EDITION_TEXT_FIELDS = ["date", "slot", "publishedAt", "nextEditionAt", "style"];
const SECTION_TEXT_FIELDS = ["key", "title"];
const STORY_TEXT_FIELDS = ["key", "kicker", "headline", "summary", "why", "newSince"];
const PHOTO_TEXT_FIELDS = ["url", "caption", "sourceUrl"];
const SOURCE_TEXT_FIELDS = ["href", "handle", "title", "postedAt"];

function checkText(
  obj: Json,
  fields: readonly string[],
  base: string,
  issues: ValidationIssue[],
): void {
  for (const field of fields) {
    const value = obj[field];
    if (typeof value !== "string") continue;
    if (FORBIDDEN_TEXT.test(value)) {
      issues.push({ path: `${base}/${field}`, message: MESSAGES.controlChars });
    }
    // A lone UTF-16 surrogate cannot be stored as text; reject it here, not as a DB 500.
    if (!value.isWellFormed()) {
      issues.push({ path: `${base}/${field}`, message: MESSAGES.wellFormed });
    }
  }
}

function checkTimestamp(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  if (typeof value === "string" && !isStrictTimestamp(value)) {
    issues.push({ path, message: MESSAGES.timestamp });
  }
}

function checkStatusUrl(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  if (typeof value === "string" && !isAllowedStatusUrl(value)) {
    issues.push({ path, message: MESSAGES.statusUrl });
  }
}

function extraRuleIssues(input: Json): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (typeof input.date === "string" && DATE_SHAPE.test(input.date)) {
    if (!isCalendarDate(input.date)) {
      issues.push({ path: "/date", message: MESSAGES.date });
    }
  }

  checkTimestamp(input.publishedAt, "/publishedAt", issues);
  checkTimestamp(input.nextEditionAt, "/nextEditionAt", issues);

  if (typeof input.publishedAt === "string" && typeof input.nextEditionAt === "string") {
    const published = Date.parse(input.publishedAt);
    const next = Date.parse(input.nextEditionAt);
    // Fails closed: an unparseable timestamp never skips the ordering rule.
    if (!Number.isFinite(published) || !Number.isFinite(next) || !(next > published)) {
      issues.push({ path: "/nextEditionAt", message: MESSAGES.nextEditionAt });
    }
  }

  checkText(input, EDITION_TEXT_FIELDS, "", issues);

  const seenSections = new Set<unknown>();
  const seenStories = new Set<string>();

  for (const [i, section] of indexedRecords(input.sections)) {
    const sectionPath = `/sections/${i}`;
    if (section.key !== undefined) {
      if (seenSections.has(section.key)) {
        issues.push({ path: `${sectionPath}/key`, message: MESSAGES.duplicateSection });
      }
      seenSections.add(section.key);
    }
    checkText(section, SECTION_TEXT_FIELDS, sectionPath, issues);

    for (const [j, story] of indexedRecords(section.stories)) {
      const storyPath = `${sectionPath}/stories/${j}`;
      if (typeof story.key === "string") {
        if (seenStories.has(story.key)) {
          issues.push({ path: `${storyPath}/key`, message: MESSAGES.duplicateStory });
        }
        seenStories.add(story.key);
      }
      checkText(story, STORY_TEXT_FIELDS, storyPath, issues);

      if (isRecord(story.photo)) {
        const photoPath = `${storyPath}/photo`;
        const { url, sourceUrl } = story.photo;
        if (typeof url === "string" && !isAllowedPhotoUrl(url)) {
          issues.push({ path: `${photoPath}/url`, message: MESSAGES.photoUrl });
        }
        checkStatusUrl(sourceUrl, `${photoPath}/sourceUrl`, issues);
        const photoPost = statusPostKey(sourceUrl);
        if (photoPost !== null) {
          const sourcePosts = indexedRecords(story.sources).map(([, source]) =>
            statusPostKey(source.href),
          );
          if (!sourcePosts.includes(photoPost)) {
            issues.push({ path: `${photoPath}/sourceUrl`, message: MESSAGES.photoSource });
          }
        }
        checkText(story.photo, PHOTO_TEXT_FIELDS, photoPath, issues);
      }

      for (const [k, source] of indexedRecords(story.sources)) {
        const sourcePath = `${storyPath}/sources/${k}`;
        checkStatusUrl(source.href, `${sourcePath}/href`, issues);
        checkTimestamp(source.postedAt, `${sourcePath}/postedAt`, issues);
        checkText(source, SOURCE_TEXT_FIELDS, sourcePath, issues);
      }
    }
  }

  return issues;
}

export function validateEditionPayload(input: Record<string, unknown>): ValidationResult {
  const validate = schemaValidator();
  const schemaOk = validate(input);
  const issues: ValidationIssue[] = schemaOk
    ? []
    : (validate.errors ?? []).map(schemaIssue);

  issues.push(...extraRuleIssues(input));

  if (issues.length > 0) {
    return { ok: false, issues: issues.slice(0, MAX_VALIDATION_ISSUES) };
  }
  return { ok: true, value: input as unknown as ValidatedEditionInput };
}
