import { NextResponse } from "next/server";
import { requireMattApi } from "@/lib/auth/require-matt-api";
import { withSecurityHeaders } from "@/lib/http";
import { readJsonBody } from "@/lib/publish/body";
import { checkVoteRateLimit } from "@/lib/publish/rate-limit";
import { findStorySection } from "@/lib/taste/edition-story";
import { parseVoteDeleteInput } from "@/lib/taste/vote-delete-input";
import { parseVoteInput, VOTE_BODY_MAX_BYTES } from "@/lib/taste/vote-input";

/*
 * POST /api/votes: Matt's "More like this" / "Less like this" taps
 * (specs/taste-taps.md "POST /api/votes contract").
 *
 * The middleware checks identity before this handler runs. Inside the handler
 * the order is part of the contract:
 *   rate limit (per IP, headers and an in-memory counter; every POST counts)
 *   -> Origin
 *   -> identity (getUser() + allowlist)
 *   -> content type -> size -> JSON -> strict shape
 *   -> edition by (date, slot) as Matt
 *   -> story by key in that payload (the server derives the section)
 *   -> upsert/delete as Matt (RLS is the third gate).
 * No body is read and the DB is not touched until identity passes.
 *
 * Nothing request-derived is ever logged: no body, cookie, email, IDs or DB
 * error message.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";

interface EditionRow {
  id: string;
  payload: unknown;
}

function json(body: unknown, status: number, headers?: Record<string, string>): Response {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

function serverError(): Response {
  // Fixed code only: never the error, which may carry IDs or the payload.
  console.error("taste_vote_store_error");
  return json({ error: "server_error" }, 500);
}

export async function POST(request: Request): Promise<Response> {
  // 0. Rate limit per client IP (specs/taste-cleanup.md 4), headers only.
  const rate = checkVoteRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  // 1-2. Origin, then identity on the server.
  const gate = await requireMattApi(request);
  if (!gate.ok) return json({ error: gate.error }, gate.status);
  const { supabase, user } = gate;

  // 3. Content type, size cap, JSON, strict shape.
  const body = await readJsonBody(request, VOTE_BODY_MAX_BYTES);
  if (!body.ok) return json({ error: body.error }, body.status);

  const parsed = parseVoteInput(body.value);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const input = parsed.value;

  try {
    // 4. Edition as Matt (RLS).
    const { data, error } = await supabase
      .from("editions")
      .select("id, payload")
      .eq("date", input.date)
      .eq("slot", input.slot)
      .maybeSingle();
    if (error) return serverError();
    if (!data) return json({ error: "not_found" }, 404);
    const edition = data as EditionRow;

    // 5. The section comes from the stored payload, never from the client.
    const sectionKey = findStorySection(edition.payload, input.storyKey);
    if (sectionKey === null) return json({ error: "not_found" }, 404);

    // 6. Write as Matt.
    if (input.vote === "none") {
      const { error: deleteError } = await supabase
        .from("taste_votes")
        .delete()
        .eq("user_id", user.id)
        .eq("edition_id", edition.id)
        .eq("story_key", input.storyKey);
      if (deleteError) return serverError();
    } else {
      const { error: upsertError } = await supabase.from("taste_votes").upsert(
        {
          user_id: user.id,
          edition_id: edition.id,
          section_key: sectionKey,
          story_key: input.storyKey,
          vote: input.vote,
        },
        { onConflict: "user_id,edition_id,story_key" },
      );
      if (upsertError) return serverError();
    }
  } catch {
    return serverError();
  }

  // 7.
  return json({ vote: input.vote }, 200);
}

/**
 * DELETE /api/votes: remove one of the reader's taps by id, or all of them
 * (specs/hub-settings.md "DELETE /api/votes"). Same order as POST: rate limit
 * (shared bucket) -> Origin -> getUser() + allowlist -> body -> strict shape
 * -> delete as Matt, always filtered by the server user's id.
 */
export async function DELETE(request: Request): Promise<Response> {
  const rate = checkVoteRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const gate = await requireMattApi(request);
  if (!gate.ok) return json({ error: gate.error }, gate.status);
  const { supabase, user } = gate;

  const body = await readJsonBody(request, VOTE_BODY_MAX_BYTES);
  if (!body.ok) return json({ error: body.error }, body.status);

  const parsed = parseVoteDeleteInput(body.value);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const input = parsed.value;

  let deleted: number;
  try {
    if ("id" in input) {
      const { count, error } = await supabase
        .from("taste_votes")
        .delete({ count: "exact" })
        .eq("id", input.id)
        .eq("user_id", user.id);
      if (error) return serverError();
      deleted = count ?? 0;
      if (deleted === 0) return json({ error: "not_found" }, 404);
    } else {
      const { count, error } = await supabase
        .from("taste_votes")
        .delete({ count: "exact" })
        .eq("user_id", user.id);
      if (error) return serverError();
      deleted = count ?? 0;
    }
  } catch {
    return serverError();
  }

  return json({ deleted }, 200);
}

/** Every other method: 405, the body is never read and Supabase is never called. */
type Handler = (request?: Request) => Promise<Response>;

const methodNotAllowed: Handler = async () =>
  json({ error: "method_not_allowed" }, 405, { Allow: "POST, DELETE" });

export const GET: Handler = methodNotAllowed;
export const PUT: Handler = methodNotAllowed;
export const PATCH: Handler = methodNotAllowed;
export const OPTIONS: Handler = methodNotAllowed;
export const HEAD: Handler = methodNotAllowed;
