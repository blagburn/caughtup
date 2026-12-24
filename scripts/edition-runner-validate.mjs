/**
 * Edition validation for the BYOK runner — mirrors src/lib/publish/validate.ts
 * (schema + extra rules). Runner payloads must omit `style`.
 */

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import editionSchema from "../src/lib/publish/edition.schema.json" with { type: "json" };

export const MAX_VALIDATION_ISSUES = 20;

let compiled = null;

function schemaValidator() {
  if (compiled === null) {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    addFormats(ajv);
    compiled = ajv.compile(editionSchema);
  }
  return compiled;
}

function schemaIssue(err) {
  const path =
    err.keyword === "required"
      ? `${err.instancePath}/${String(err.params.missingProperty)}`
      : err.instancePath;
  return { path, message: err.message ?? "Invalid value" };
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function indexedRecords(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  value.forEach((item, index) => {
    if (isRecord(item)) out.push([index, item]);
  });
  return out;
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isCalendarDate(value) {
  const match = DATE_SHAPE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const monthDays = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= monthDays[month - 1];
}

const TIMESTAMP_SHAPE =
  /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function isStrictTimestamp(value) {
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
const STATUS_HOSTS = new Set(["x.com", "twitter.com"]);

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isAllowedStatusUrl(value) {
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

function statusPostKey(value) {
  if (typeof value !== "string" || !isAllowedStatusUrl(value)) return null;
  const match = STATUS_URL_PARTS.exec(value);
  return match ? `${match[1].toLowerCase()}/${match[2]}` : null;
}

const PHOTO_URL_PREFIX = "https://pbs.twimg.com/";
const PHOTO_URL_SHAPE = /^https:\/\/pbs\.twimg\.com\/[A-Za-z0-9_\-./%?=&]+$/;
const MAX_PHOTO_URL_LENGTH = 500;
const DOT_SEGMENTS = new Set([".", ".."]);

function hasDotSegment(value) {
  const pathAndQuery = value.slice(PHOTO_URL_PREFIX.length - 1);
  const path = pathAndQuery.split(/[?#]/, 1)[0] ?? "";
  return path.split("/").some((segment) => {
    if (DOT_SEGMENTS.has(segment)) return true;
    try {
      return decodeURIComponent(segment)
        .split("/")
        .some((part) => DOT_SEGMENTS.has(part));
    } catch {
      return true;
    }
  });
}

function isAllowedPhotoUrl(value) {
  if (value.length > MAX_PHOTO_URL_LENGTH) return false;
  if (!PHOTO_URL_SHAPE.test(value)) return false;
  if (value.includes("\\")) return false;
  const url = parseUrl(value);
  if (url === null) return false;
  if (url.protocol !== "https:" || url.hostname !== "pbs.twimg.com") return false;
  if (url.username !== "" || url.password !== "" || url.port !== "") return false;
  if (hasDotSegment(value)) return false;
  return true;
}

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
  style: "must be omitted (server assigns style)",
};

const EDITION_TEXT_FIELDS = ["date", "slot", "publishedAt", "nextEditionAt", "style"];
const SECTION_TEXT_FIELDS = ["key", "title"];
const STORY_TEXT_FIELDS = ["key", "kicker", "headline", "summary", "why", "newSince"];
const PHOTO_TEXT_FIELDS = ["url", "caption", "sourceUrl"];
const SOURCE_TEXT_FIELDS = ["href", "handle", "title", "postedAt"];

function checkText(obj, fields, base, issues) {
  for (const field of fields) {
    const value = obj[field];
    if (typeof value !== "string") continue;
    if (FORBIDDEN_TEXT.test(value)) {
      issues.push({ path: `${base}/${field}`, message: MESSAGES.controlChars });
    }
    if (!value.isWellFormed()) {
      issues.push({ path: `${base}/${field}`, message: MESSAGES.wellFormed });
    }
  }
}

function checkTimestamp(value, path, issues) {
  if (typeof value === "string" && !isStrictTimestamp(value)) {
    issues.push({ path, message: MESSAGES.timestamp });
  }
}

function checkStatusUrl(value, path, issues) {
  if (typeof value === "string" && !isAllowedStatusUrl(value)) {
    issues.push({ path, message: MESSAGES.statusUrl });
  }
}

function extraRuleIssues(input) {
  const issues = [];

  if (input.style !== undefined) {
    issues.push({ path: "/style", message: MESSAGES.style });
  }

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
    if (!Number.isFinite(published) || !Number.isFinite(next) || !(next > published)) {
      issues.push({ path: "/nextEditionAt", message: MESSAGES.nextEditionAt });
    }
  }

  checkText(input, EDITION_TEXT_FIELDS, "", issues);

  const seenSections = new Set();
  const seenStories = new Set();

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

/**
 * @param {Record<string, unknown>} input
 * @returns {{ ok: true } | { ok: false, issues: Array<{ path: string, message: string }> }}
 */
export function validateRunnerEdition(input) {
  const validate = schemaValidator();
  const schemaOk = validate(input);
  const issues = schemaOk ? [] : (validate.errors ?? []).map(schemaIssue);
  issues.push(...extraRuleIssues(input));

  if (issues.length > 0) {
    return { ok: false, issues: issues.slice(0, MAX_VALIDATION_ISSUES) };
  }
  return { ok: true };
}