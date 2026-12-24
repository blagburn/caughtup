import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const CONTROLS_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "components", "hub", "SettingsControls.tsx");
const ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
describe("settings controls", () => {
  it("SC1 removes exactly the requested tap with a same-origin DELETE", async () => {
    const { removeTasteTap } = await import("@/components/hub/SettingsControls");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"deleted":1}', { status: 200 }));
    await expect(removeTasteTap(ID, fetchImpl)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: ID }), credentials: "same-origin" });
  });
  it("SC2 requires confirmation: the first press and Cancel send nothing, Confirm reset sends one DELETE", async () => {
    const { SettingsControls, pressReset, resetConfirmReducer } = await import("@/components/hub/SettingsControls");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"deleted":3}', { status: 200 }));
    const globalFetch = vi.spyOn(globalThis, "fetch").mockImplementation(fetchImpl);
    try {
      await expect(pressReset("idle", fetchImpl)).resolves.toEqual({ state: "confirming", sent: false, ok: true });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(resetConfirmReducer("confirming", "cancel")).toBe("idle");
      expect(fetchImpl).not.toHaveBeenCalled();
      const idle = renderToStaticMarkup(React.createElement(SettingsControls, { recent: [{ id: ID, headline: "Fixture tap" }], initialConfirmState: "idle" }));
      expect(idle).toContain("Reset all taste taps");
      expect(idle).not.toContain("Confirm reset");
      const html = renderToStaticMarkup(React.createElement(SettingsControls, { recent: [{ id: ID, headline: "Fixture tap" }], initialConfirmState: "confirming" }));
      expect(html).toMatch(/<button\b[^>]*>Confirm reset<\/button>/);
      expect(html).toMatch(/<button\b[^>]*>Cancel<\/button>/);
      expect(fetchImpl).not.toHaveBeenCalled();
      await expect(pressReset("confirming", fetchImpl)).resolves.toEqual({ state: "idle", sent: true, ok: true });
      expect(fetchImpl).toHaveBeenCalledExactlyOnceWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }), credentials: "same-origin" });
      const failing = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 500 }));
      await expect(pressReset("confirming", failing)).resolves.toEqual({ state: "confirming", sent: true, ok: false });
      expect(failing).toHaveBeenCalledOnce();
    } finally { globalFetch.mockRestore(); }
    const source = readFileSync(CONTROLS_SOURCE, "utf8");
    const pressBody = source.slice(source.indexOf("export async function pressReset("), source.indexOf("const REMOVE_FAILED"));
    expect(source.match(/\bresetTasteTaps\(/g)).toHaveLength(2);
    expect(pressBody.match(/\bresetTasteTaps\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/onClick=\{[^}]*resetConfirmReducer\([^)]*"request"/);
  });
  it("SC3 reports all non-200 responses and renders the exact failure messages", async () => {
    const { SettingsControls, removeTasteTap, resetTasteTaps } = await import("@/components/hub/SettingsControls");
    for (const status of [201, 204, 400, 401, 403, 404, 429, 500]) {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
      await expect(removeTasteTap(ID, fetchImpl)).resolves.toEqual({ ok: false });
      await expect(resetTasteTaps(fetchImpl)).resolves.toEqual({ ok: false });
    }
    for (const [initialError, text] of [["remove", "Could not remove that tap."], ["reset", "Could not reset taste taps."]] as const) {
      const html = renderToStaticMarkup(React.createElement(SettingsControls, { recent: [{ id: ID, headline: "Fixture tap" }], initialError }));
      expect(html).toContain(text);
    }
  });
});
