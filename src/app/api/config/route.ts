import { NextResponse } from "next/server";
import {
  getReaderConfigReader,
  getReaderConfigReaderOverride,
} from "@/lib/db/reader-config-reader";
import { withSecurityHeaders } from "@/lib/http";
import { verifyPublishAuth } from "@/lib/publish/auth";
import { checkPublishRateLimit } from "@/lib/publish/rate-limit";
import { toRunnerConfigPayload } from "@/lib/reader-config/runner-payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = "no-store";

function json(body: unknown, status: number, headers?: Record<string, string>): Response {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", NO_STORE);
  return withSecurityHeaders(res);
}

export async function GET(request: Request): Promise<Response> {
  const rate = checkPublishRateLimit(request.headers);
  if (rate.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  if (!verifyPublishAuth(request.headers.get("authorization"), process.env.CAUGHTUP_PUBLISH_TOKEN)) {
    return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  try {
    const reader = getReaderConfigReaderOverride() ?? getReaderConfigReader();
    if (reader === null) return json({ error: "unavailable" }, 503);
    const config = await reader.readConfig();
    if (config === null) return json({ error: "unavailable" }, 503);
    return json(toRunnerConfigPayload(config), 200);
  } catch {
    return json({ error: "server_error" }, 500);
  }
}