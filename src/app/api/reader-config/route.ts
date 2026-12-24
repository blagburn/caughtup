import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { requireMattApi } from "@/lib/auth/require-matt-api";
import { withSecurityHeaders } from "@/lib/http";
import { fallbackReaderConfig, readerConfigFromRow, readerConfigToRow } from "@/lib/reader-config/row";
import { parseReaderConfigInput } from "@/lib/reader-config/validate";
import { readJsonBody } from "@/lib/publish/body";
import { checkVoteRateLimit } from "@/lib/publish/rate-limit";
import type { ReaderConfig } from "@/lib/reader-config/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";
const ROW_ID = "default";

function json(body: unknown, status: number, headers?: Record<string, string>): Response {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

async function loadConfig(supabase: SupabaseClient): Promise<ReaderConfig> {
  const { data, error } = await supabase.from("reader_config").select("*").eq("id", ROW_ID).maybeSingle();
  if (error || !data) return fallbackReaderConfig();
  const parsed = readerConfigFromRow({
    id: String(data.id),
    sections: data.sections,
    never_miss_handles: data.never_miss_handles as string[],
    schedule_slots: data.schedule_slots as string[],
    timezone: String(data.timezone),
    style_mode: String(data.style_mode),
    reading_theme: String(data.reading_theme),
    muted_topics: data.muted_topics as string[] | null | undefined,
    editors_note: data.editors_note as string | null | undefined,
  });
  return parsed ?? fallbackReaderConfig();
}

export async function GET(request: Request): Promise<Response> {
  const rate = checkVoteRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const auth = await requireMattApi(request);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    const config = await loadConfig(auth.supabase);
    return json(config, 200);
  } catch {
    return json({ error: "server_error" }, 500);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const rate = checkVoteRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const auth = await requireMattApi(request);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const body = await readJsonBody(request, 32_768);
  if (!body.ok) return json({ error: body.error }, body.status);

  const parsed = parseReaderConfigInput(body.value);
  if (!parsed.ok) return json({ error: "invalid_input", issues: parsed.issues }, 400);

  try {
    const row = { id: ROW_ID, ...readerConfigToRow(parsed.value) };
    const { error } = await auth.supabase.from("reader_config").upsert(row, { onConflict: "id" });
    if (error) return json({ error: "server_error" }, 500);
    return json(parsed.value, 200);
  } catch {
    return json({ error: "server_error" }, 500);
  }
}