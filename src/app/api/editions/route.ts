import { NextResponse } from "next/server";
import { getPublisherStore } from "@/lib/db/publisher";
import { appUrl, withSecurityHeaders } from "@/lib/http";
import { verifyPublishAuth } from "@/lib/publish/auth";
import { readJsonBody } from "@/lib/publish/body";
import { checkPublishRateLimit } from "@/lib/publish/rate-limit";
import {
  getEditionStoreOverride,
  jsonEqual,
  type EditionStoreTx,
  type StoredEdition,
  type StoryRowInput,
} from "@/lib/publish/store";
import { assignEditionStyle, type EditionStyle } from "@/lib/publish/style";
import {
  MAX_VALIDATION_ISSUES,
  validateEditionPayload,
  type ValidatedEditionInput,
  type ValidationIssue,
} from "@/lib/publish/validate";

/*
 * POST /api/editions: how the 6:30 routines publish an edition
 * (specs/slice-2-publish-api.md section A). Public at the middleware level;
 * this handler authenticates with the bearer token itself.
 *
 * Order is part of the contract: rate limit (headers only) -> auth (before
 * the body or content type is touched) -> content type -> size -> JSON -> schema -> extra rules -> style
 * -> store. Published editions never change: a replay of the same payload
 * answers 200, a different payload for the same (date, slot) answers 409.
 *
 * Nothing request-derived is ever logged: not the token, the Authorization
 * header, the payload, the DB URL, or a DB error message.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";
const NEW_SINCE_MESSAGE =
  "must be set when the story key appeared in an earlier edition";

function json(body: unknown, status: number, headers?: Record<string, string>): Response {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

function unauthorized(): Response {
  return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
}

function validationFailed(issues: readonly ValidationIssue[]): Response {
  return json(
    { error: "validation_failed", issues: issues.slice(0, MAX_VALIDATION_ISSUES) },
    400,
  );
}

function storyRows(edition: ValidatedEditionInput): StoryRowInput[] {
  return edition.sections.flatMap((section) =>
    section.stories.map((story, position) => ({
      section_key: section.key,
      story_key: story.key,
      position,
    })),
  );
}

function missingNewSince(
  edition: ValidatedEditionInput,
  repeated: ReadonlySet<string>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  edition.sections.forEach((section, i) => {
    section.stories.forEach((story, j) => {
      if (repeated.has(story.key) && !story.newSince?.trim()) {
        issues.push({ path: `/sections/${i}/stories/${j}/newSince`, message: NEW_SINCE_MESSAGE });
      }
    });
  });
  return issues;
}

async function storeEdition(
  tx: EditionStoreTx,
  edition: ValidatedEditionInput,
  payload: Record<string, unknown>,
  style: EditionStyle,
): Promise<Response> {
  const { date, slot } = edition;
  const url = appUrl(`/e/${date}/${slot}`);

  // Published editions never change: same payload -> 200, otherwise 409.
  const answerExisting = (existing: StoredEdition | null): Response =>
    existing !== null && jsonEqual(existing.payload, payload)
      ? json({ url, style: existing.style }, 200)
      : json({ error: "conflict" }, 409);

  const existing = await tx.findEdition(date, slot);
  if (existing !== null) return answerExisting(existing);

  const rows = storyRows(edition);
  const repeated = await tx.findEarlierRepeatedKeys(
    date,
    slot,
    rows.map((row) => row.story_key),
  );
  const newSinceIssues = missingNewSince(edition, repeated);
  if (newSinceIssues.length > 0) return validationFailed(newSinceIssues);

  const { inserted } = await tx.insertEditionIfAbsent({
    date,
    slot,
    style,
    published_at: edition.publishedAt,
    next_edition_at: edition.nextEditionAt,
    reads_used: edition.readsUsed ?? 0,
    payload,
    stories: rows,
  });
  if (!inserted) {
    // Lost a concurrent insert race: answer from the winner's row.
    return answerExisting(await tx.findEdition(date, slot));
  }

  return json({ url, style }, 201);
}

export async function POST(request: Request): Promise<Response> {
  // 0. Rate limit per client IP (specs/publish-rate-limit.md), headers only.
  const rate = checkPublishRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  // 1. Auth, before the body or the content type is looked at.
  if (!verifyPublishAuth(request.headers.get("authorization"), process.env.CAUGHTUP_PUBLISH_TOKEN)) {
    return unauthorized();
  }

  // 2-4. Content type, size cap, JSON.
  const body = await readJsonBody(request);
  if (!body.ok) return json({ error: body.error }, body.status);

  // 5-6. Schema + extra rules.
  const validation = validateEditionPayload(body.value);
  if (!validation.ok) return validationFailed(validation.issues);
  const edition = validation.value;

  // 7. Style is a pure function of the date; a disagreeing `style` is rejected.
  const style = assignEditionStyle(edition.date);
  if (edition.style !== undefined && edition.style !== style) {
    return json({ error: "style_mismatch" }, 409);
  }

  // 8. Store.
  const payload: Record<string, unknown> = { ...body.value };
  delete payload.style;

  try {
    // Inside the try: a throwing pool constructor is the fixed 500 too.
    const store = getEditionStoreOverride() ?? getPublisherStore();
    if (store === null) return json({ error: "unavailable" }, 503);
    return await store.withTransaction((tx) => storeEdition(tx, edition, payload, style));
  } catch {
    // Fixed code only: never the error, which may carry the URL or payload.
    console.error("publish_store_error");
    return json({ error: "server_error" }, 500);
  }
}

/** Every other method: 405, no auth needed, the body is never read. */
type Handler = (request?: Request) => Promise<Response>;

const methodNotAllowed: Handler = async () =>
  json({ error: "method_not_allowed" }, 405, { Allow: "POST" });

export const GET: Handler = methodNotAllowed;
export const PUT: Handler = methodNotAllowed;
export const PATCH: Handler = methodNotAllowed;
export const DELETE: Handler = methodNotAllowed;
export const OPTIONS: Handler = methodNotAllowed;
export const HEAD: Handler = methodNotAllowed;
