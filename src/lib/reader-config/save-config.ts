import type { ReaderConfig } from "@/lib/reader-config/types";

export type SaveReaderConfigResult =
  | { ok: true; config: ReaderConfig }
  | { ok: false; reason: "http" | "network" };

/** PUT /api/reader-config (inject fetch for tests). */
export async function saveReaderConfig(
  payload: ReaderConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<SaveReaderConfigResult> {
  try {
    const res = await fetchImpl("/api/reader-config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json()) as ReaderConfig | { error?: string };
    if (!res.ok) return { ok: false, reason: "http" };
    return { ok: true, config: body as ReaderConfig };
  } catch {
    return { ok: false, reason: "network" };
  }
}