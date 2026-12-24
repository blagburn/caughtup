import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_READER_CONFIG } from "@/lib/reader-config/defaults";
import { assembleReaderConfig } from "@/lib/reader-config/assemble";
import { isReaderConfigDirty } from "@/lib/reader-config/snapshot";
import { saveReaderConfig } from "@/lib/reader-config/save-config";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("reader config editor", () => {
  it("RC1 detects dirty state when timezone changes", () => {
    const changed = { ...DEFAULT_READER_CONFIG, timezone: "America/New_York" };
    expect(isReaderConfigDirty(DEFAULT_READER_CONFIG, changed)).toBe(true);
    expect(isReaderConfigDirty(DEFAULT_READER_CONFIG, DEFAULT_READER_CONFIG)).toBe(false);
  });

  it("RC2 assemble merges textarea fields", () => {
    const merged = assembleReaderConfig(DEFAULT_READER_CONFIG, "@watch\n", "politics\n");
    expect(merged.neverMissHandles).toEqual(["@watch"]);
    expect(merged.mutedTopics).toEqual(["politics"]);
  });

  it("RC3 saveReaderConfig calls PUT with JSON body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(DEFAULT_READER_CONFIG), { status: 200 }),
    );
    const result = await saveReaderConfig(DEFAULT_READER_CONFIG, fetchImpl);
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/reader-config",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("RC4 renders timing badges without sticky bar when clean", async () => {
    const { ReaderConfigEditor } = await import("@/components/hub/ReaderConfigEditor");
    const html = renderToStaticMarkup(
      React.createElement(ReaderConfigEditor, { initial: DEFAULT_READER_CONFIG }),
    );
    expect(html).toContain("Applies immediately");
    expect(html).toContain("Applies on next edition");
    expect(html).not.toContain("hub-rc-savebar");
  });
});