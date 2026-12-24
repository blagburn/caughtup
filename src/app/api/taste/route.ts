import { NextResponse } from "next/server";
import { getTasteReader, getTasteReaderOverride } from "@/lib/db/taste-reader";
import { withSecurityHeaders } from "@/lib/http";
import { verifyPublishAuth } from "@/lib/publish/auth";
import { checkPublishRateLimit } from "@/lib/publish/rate-limit";
import {
  buildTasteSummary,
  DEFAULT_TASTE_WINDOW_DAYS,
  MAX_TASTE_WINDOW_DAYS,
  MIN_TASTE_WINDOW_DAYS,
} from "@/lib/taste/summary";

/*
 * GET /api/taste: the routine's compact summary of Matt's recent taste taps
 * (specs/taste-taps.md "GET /api/taste contract"). Public at the middleware
 * level; this handler authenticates with the publish bearer token itself.
 *
 * Order is part of the contract: rate limit (headers only, shared with
 * POST /api/editions) -> bearer auth (before the query string is read) ->
 * strict query -> reader -> pure summary.
 *
 * Nothing request-derived is ever logged: not the token, the Authorization
 * header, the DB URL, or a DB error message.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";
const DAYS_PATTERN = /^[1-9][0-9]{0,1}$/;

function json(body: unknown, status: number, headers?: Record<string, string>): Response {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

/** Only `days` is allowed, at most once, as a plain integer 1..90; absent means 30. */
function parseDays(url: string): number | null {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return null;
  }

  const keys = [...params.keys()];
  if (keys.length === 0) return DEFAULT_TASTE_WINDOW_DAYS;
  if (keys.length !== 1 || keys[0] !== "days") return null;

  const raw = params.get("days") ?? "";
  if (!DAYS_PATTERN.test(raw)) return null;
  const days = Number(raw);
  return days >= MIN_TASTE_WINDOW_DAYS && days <= MAX_TASTE_WINDOW_DAYS ? days : null;
}

export async function GET(request: Request): Promise<Response> {
  // 0. Rate limit per client IP, headers only (same budget as publishing).
  const rate = checkPublishRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  // 1. Auth, before the query string is looked at.
  if (!verifyPublishAuth(request.headers.get("authorization"), process.env.CAUGHTUP_PUBLISH_TOKEN)) {
    return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  // 2. Query.
  const days = parseDays(request.url);
  if (days === null) return json({ error: "invalid_input" }, 400);

  // 3-4. Read and summarize.
  try {
    // Inside the try: a throwing client constructor is the fixed 500 too.
    const reader = getTasteReaderOverride() ?? getTasteReader();
    if (reader === null) return json({ error: "unavailable" }, 503);
    const rows = await reader.readRecentVotes(days);
    return json(buildTasteSummary(rows, { windowDays: days }), 200);
  } catch {
    // Fixed code only: never the error, which may carry the URL.
    console.error("taste_read_error");
    return json({ error: "server_error" }, 500);
  }
}

/** Every other method: 405, no auth needed, the body is never read, no rate-limit budget used. */
type Handler = (request?: Request) => Promise<Response>;

const methodNotAllowed: Handler = async () =>
  json({ error: "method_not_allowed" }, 405, { Allow: "GET" });

export const POST: Handler = methodNotAllowed;
export const PUT: Handler = methodNotAllowed;
export const PATCH: Handler = methodNotAllowed;
export const DELETE: Handler = methodNotAllowed;
export const OPTIONS: Handler = methodNotAllowed;
export const HEAD: Handler = methodNotAllowed;
