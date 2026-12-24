#!/usr/bin/env node
/**
 * BYOK edition runner — read-only X fetch, LLM compose, validate, POST /api/editions.
 * See specs/edition-runner.md and runner/README.md.
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import setupSchema from "../runner/setup.schema.json" with { type: "json" };
import { validateRunnerEdition } from "./edition-runner-validate.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SECTION_KEYS = ["front", "ai", "baseball", "faith", "markets", "people"];

const FORBIDDEN_TEXT =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

/** Strip control / bidi chars from strings in edition JSON (shallow walk). */
export function sanitizeEditionStrings(value) {
  if (typeof value === "string") {
    return value.replace(FORBIDDEN_TEXT, "");
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeEditionStrings);
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeEditionStrings(v);
    }
    return out;
  }
  return value;
}

export function resolveEnvRef(field, label) {
  if (typeof field === "string") return field.trim();
  if (field && typeof field === "object" && typeof field.env === "string") {
    const v = process.env[field.env];
    if (v === undefined || v.trim() === "") {
      throw new Error(`Missing environment variable ${field.env} (${label})`);
    }
    return v.trim();
  }
  throw new Error(`Invalid ${label}: expected string or { "env": "NAME" }`);
}

let setupValidator = null;

function validateSetup(setup) {
  if (setupValidator === null) {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    addFormats(ajv);
    setupValidator = ajv.compile(setupSchema);
  }
  if (!setupValidator(setup)) {
    const issues = (setupValidator.errors ?? [])
      .map((e) => e.instancePath || "(root)")
      .join(", ");
    throw new Error(`Invalid setup.json: ${issues}`);
  }
}

export async function loadSetup(setupPath) {
  const raw = await readFile(setupPath, "utf8");
  const setup = JSON.parse(raw);
  validateSetup(setup);
  return setup;
}

export async function loadSeenStories(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const data = JSON.parse(raw);
    const keys = Array.isArray(data.storyKeys) ? data.storyKeys : [];
    return new Set(keys.filter((k) => typeof k === "string"));
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return new Set();
    }
    throw err;
  }
}

export function collectStoryKeys(edition) {
  const keys = [];
  if (!edition || !Array.isArray(edition.sections)) return keys;
  for (const section of edition.sections) {
    if (!section || !Array.isArray(section.stories)) continue;
    for (const story of section.stories) {
      if (story && typeof story.key === "string") keys.push(story.key);
    }
  }
  return keys;
}

/** Ensure newSince when key is in local seen set; strip style. */
export function applySeenStories(edition, seenKeys) {
  const copy = structuredClone(edition);
  delete copy.style;
  if (!Array.isArray(copy.sections)) return copy;
  for (const section of copy.sections) {
    if (!section || !Array.isArray(section.stories)) continue;
    for (const story of section.stories) {
      if (!story || typeof story.key !== "string") continue;
      if (seenKeys.has(story.key) && !String(story.newSince ?? "").trim()) {
        story.newSince = "Updated since you last saw this story.";
      }
    }
  }
  return copy;
}

export function mergeSeenAfterPublish(seenKeys, edition) {
  const merged = new Set(seenKeys);
  for (const key of collectStoryKeys(edition)) {
    merged.add(key);
  }
  return [...merged].sort();
}

const SECRET_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9]{20,}/g,
  /\bxai-[A-Za-z0-9]{20,}/g,
  /\b[A-Fa-f0-9]{64}\b/g,
];

export function redactSecrets(text) {
  let out = String(text);
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

export function buildLlmRequest(provider, model, systemPrompt, userPrompt) {
  const p = provider.toLowerCase();
  if (p === "xai") {
    return {
      url: "https://api.x.ai/v1/chat/completions",
      headers: { "content-type": "application/json" },
      body: {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
      },
    };
  }
  if (p === "openai") {
    return {
      url: "https://api.openai.com/v1/chat/completions",
      headers: { "content-type": "application/json" },
      body: {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
      },
    };
  }
  if (p === "anthropic") {
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01" },
      body: {
        model,
        max_tokens: 8192,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      },
    };
  }
  throw new Error(`Unsupported LLM provider: ${provider}`);
}

export function parseLlmEditionText(provider, responseJson) {
  const p = provider.toLowerCase();
  let text = "";
  if (p === "anthropic") {
    const block = responseJson?.content?.find((b) => b?.type === "text");
    text = block?.text ?? "";
  } else {
    text = responseJson?.choices?.[0]?.message?.content ?? "";
  }
  const trimmed = String(text).trim();
  if (!trimmed) throw new Error("LLM returned empty content");
  return JSON.parse(trimmed);
}

function usage() {
  return `Usage: node scripts/generate-edition.mjs [options]

  --setup <path>     Config (default: runner/setup.json)
  --slot morning|evening
  --dry-run          Validate and print JSON; no POST
  --fixture <path>   With --dry-run, load edition JSON (skip X/LLM)
  --help             Show this help
`;
}

export function parseArgs(argv) {
  const args = { setup: "runner/setup.json", slot: null, dryRun: false, fixture: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--setup") args.setup = argv[++i];
    else if (a === "--slot") args.slot = argv[++i];
    else if (a === "--fixture") args.fixture = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

function editionDateInZone(timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}

function buildTimestamps(slot, timeZone) {
  const date = editionDateInZone(timeZone);
  const now = new Date();
  const publishedAt = now.toISOString();
  const next = new Date(now);
  if (slot === "morning") {
    next.setUTCHours(next.getUTCHours() + 4);
  } else if (slot === "midday") {
    next.setUTCHours(next.getUTCHours() + 6);
  } else {
    next.setUTCDate(next.getUTCDate() + 1);
    next.setUTCHours(12, 30, 0, 0);
  }
  return { date, publishedAt, nextEditionAt: next.toISOString() };
}

export async function fetchRunnerConfig(appOrigin, publishToken) {
  const url = `${appOrigin.replace(/\/$/, "")}/api/config`;
  try {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${publishToken}` },
    });
    if (res.status === 503 || res.status === 401) return null;
    if (!res.ok) return null;
    return JSON.parse(await res.text());
  } catch {
    return null;
  }
}

export function mergeSetupWithRunnerConfig(setup, remote) {
  if (!remote || remote.schemaVersion !== 1 || !Array.isArray(remote.sections)) {
    return { setup, remote: null };
  }
  const enabled = remote.sections.filter((section) => section && section.enabled !== false);
  const sectionRows = enabled.map((section) => ({
    key: section.key,
    title: section.title,
  }));
  const nextSetup = {
    ...setup,
    timezone: remote.timezone ?? setup.timezone,
    sections: sectionRows.length >= 4 ? sectionRows : setup.sections,
  };
  return {
    setup: nextSetup,
    remote: {
      neverMissHandles: remote.neverMissHandles ?? [],
      styleMode: remote.styleMode ?? "auto",
      scheduleSlots: remote.scheduleSlots ?? ["morning", "evening"],
      mutedTopics: remote.mutedTopics ?? [],
      editorsNote: remote.editorsNote ?? "",
    },
  };
}

async function fetchTasteSummary(appOrigin, publishToken) {
  const url = `${appOrigin.replace(/\/$/, "")}/api/taste?days=30`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${publishToken}` },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`taste fetch failed (${res.status}): ${redactSecrets(text).slice(0, 200)}`);
  }
  return JSON.parse(text);
}

/**
 * Read-only user post timeline. API root comes from setup (see runner/README.md).
 */
async function fetchXPosts(apiRoot, userId, bearerToken, maxResults = 40) {
  const root = apiRoot.replace(/\/$/, "");
  const params = new URLSearchParams({
    max_results: String(Math.min(maxResults, 100)),
    "tweet.fields": "created_at,author_id",
    expansions: "author_id",
    "user.fields": "username",
  });
  const url = `${root}/users/${encodeURIComponent(userId)}/tweets?${params}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`X timeline fetch failed (${res.status}): ${redactSecrets(text).slice(0, 200)}`);
  }
  return JSON.parse(text);
}

function buildPrompt(setup, xPayload, tasteSummary, readerHints) {
  const sectionList = setup.sections
    .map((s) => `- ${s.key}: ${s.title}`)
    .join("\n");
  const tasteBlock = tasteSummary
    ? `\nTaste summary (lean picks toward "more", away from "less"):\n${JSON.stringify(tasteSummary).slice(0, 4000)}`
    : "";
  const muted =
    readerHints?.mutedTopics?.length > 0
      ? `\nMuted topics (skip or de-prioritize stories about): ${readerHints.mutedTopics.join(", ")}`
      : "";
  const editorNote =
    readerHints?.editorsNote?.trim().length > 0
      ? `\nEditor's note: ${readerHints.editorsNote.trim()}`
      : "";
  const styleHint =
    readerHints?.styleMode && readerHints.styleMode !== "auto"
      ? `\nEdition voice/style hint: ${readerHints.styleMode}`
      : "";
  return {
    system: `You produce caughtUp edition JSON only (schemaVersion 1). Sections (4-6):\n${sectionList}\nDo not include "style". Use stable lowercase story keys. Status URLs https://x.com/handle/status/id. Summaries plain text, no HTML.${muted}${editorNote}${styleHint}`,
    user: `Recent posts from X (read-only):\n${JSON.stringify(xPayload).slice(0, 12000)}${tasteBlock}\n\nReturn one JSON object matching the edition schema.`,
  };
}

async function callLlm(setup, systemPrompt, userPrompt, apiKey) {
  const { provider, model } = setup.llm;
  const req = buildLlmRequest(provider, model, systemPrompt, userPrompt);
  const headers = { ...req.headers };
  const p = provider.toLowerCase();
  if (p === "anthropic") {
    headers["x-api-key"] = apiKey;
  } else {
    headers.authorization = `Bearer ${apiKey}`;
  }
  const res = await fetch(req.url, {
    method: "POST",
    headers,
    body: JSON.stringify(req.body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`LLM request failed (${res.status}): ${redactSecrets(text).slice(0, 300)}`);
  }
  const parsed = JSON.parse(text);
  let edition = parseLlmEditionText(provider, parsed);
  edition = sanitizeEditionStrings(edition);
  return edition;
}

async function postEdition(appOrigin, publishToken, payload) {
  const url = `${appOrigin.replace(/\/$/, "")}/api/editions`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${publishToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  return { status: res.status, body };
}

export async function runDryRunFixture(fixturePath, seenPath) {
  const raw = await readFile(fixturePath, "utf8");
  let edition = JSON.parse(raw);
  edition = sanitizeEditionStrings(edition);
  const seen = await loadSeenStories(seenPath ?? path.join(REPO_ROOT, "runner/seen-stories.json"));
  edition = applySeenStories(edition, seen);
  const validation = validateRunnerEdition(edition);
  if (!validation.ok) {
    throw new Error(`validation_failed: ${JSON.stringify(validation.issues)}`);
  }
  return edition;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(usage());
    return;
  }

  const setupPath = path.isAbsolute(args.setup) ? args.setup : path.join(REPO_ROOT, args.setup);
  let setup = await loadSetup(setupPath);

  const seenPath = path.isAbsolute(setup.seenStoriesPath)
    ? setup.seenStoriesPath
    : path.join(REPO_ROOT, setup.seenStoriesPath);

  if (args.dryRun && args.fixture) {
    const edition = await runDryRunFixture(
      path.isAbsolute(args.fixture) ? args.fixture : path.join(REPO_ROOT, args.fixture),
      seenPath,
    );
    process.stdout.write(`${JSON.stringify(edition, null, 2)}\n`);
    return;
  }

  const appOrigin = resolveEnvRef(setup.appOrigin, "appOrigin");
  const publishToken = resolveEnvRef(setup.publishToken, "publishToken");
  const remoteConfig = await fetchRunnerConfig(appOrigin, publishToken);
  const merged = mergeSetupWithRunnerConfig(setup, remoteConfig);
  setup = merged.setup;

  const slot = args.slot ?? setup.slot;
  if (slot !== "morning" && slot !== "midday" && slot !== "evening") {
    throw new Error('--slot must be "morning", "midday", or "evening"');
  }
  if (merged.remote?.scheduleSlots && !merged.remote.scheduleSlots.includes(slot)) {
    throw new Error(`slot "${slot}" is not enabled in remote reader config`);
  }
  const seen = await loadSeenStories(seenPath);

  let edition;

  if (args.dryRun) {
    throw new Error("--dry-run requires --fixture <path> (live X/LLM dry-run is not supported)");
  }

  const apiRoot = resolveEnvRef(setup.xApi.apiRoot, "xApi.apiRoot");
  const xBearer = resolveEnvRef(setup.xApi.bearerToken, "xApi.bearerToken");
  const xUserId = resolveEnvRef(setup.xApi.userId, "xApi.userId");
  const llmKey = resolveEnvRef(setup.llm.apiKey, "llm.apiKey");

  let tasteSummary = null;
  if (setup.tasteUrl === true) {
    tasteSummary = await fetchTasteSummary(appOrigin, publishToken);
  }

  const xPayload = await fetchXPosts(apiRoot, xUserId, xBearer);
  const prompts = buildPrompt(setup, xPayload, tasteSummary, merged.remote);
  edition = await callLlm(setup, prompts.system, prompts.user, llmKey);

  const stamps = buildTimestamps(slot, setup.timezone ?? "America/Chicago");
  edition = {
    ...edition,
    schemaVersion: 1,
    date: edition.date ?? stamps.date,
    slot,
    publishedAt: edition.publishedAt ?? stamps.publishedAt,
    nextEditionAt: edition.nextEditionAt ?? stamps.nextEditionAt,
    sections: edition.sections ?? setup.sections.map((s) => ({ ...s, stories: [] })),
  };

  edition = applySeenStories(edition, seen);
  edition = sanitizeEditionStrings(edition);
  delete edition.style;

  const validation = validateRunnerEdition(edition);
  if (!validation.ok) {
    throw new Error(`validation_failed: ${JSON.stringify(validation.issues)}`);
  }

  const post = await postEdition(appOrigin, publishToken, edition);
  if (post.status === 201) {
    const storyKeys = mergeSeenAfterPublish(seen, edition);
    await writeFile(seenPath, `${JSON.stringify({ storyKeys }, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(post.body)}\n`);
    return;
  }
  if (post.status === 200) {
    process.stdout.write(`${JSON.stringify(post.body)}\n`);
    return;
  }

  throw new Error(`publish failed (${post.status}): ${redactSecrets(JSON.stringify(post.body))}`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    process.stderr.write(`generate-edition: ${msg}\n`);
    process.exit(1);
  });
}

export function stableEditionHash(edition) {
  return createHash("sha256").update(JSON.stringify(edition)).digest("hex").slice(0, 16);
}

export { SECTION_KEYS, REPO_ROOT };