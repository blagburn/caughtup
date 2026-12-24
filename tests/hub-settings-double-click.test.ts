import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { refresh, hooks } = vi.hoisted(() => {
  const slots: unknown[] = [];
  let index = 0;
  return {
    refresh: vi.fn(),
    hooks: {
      reset() { slots.length = 0; index = 0; },
      begin() { index = 0; },
      useState<T>(initial: T | (() => T)) {
        const i = index++;
        if (!(i in slots)) slots[i] = typeof initial === "function" ? (initial as () => T)() : initial;
        const set = (next: T | ((current: T) => T)) => {
          slots[i] = typeof next === "function" ? (next as (current: T) => T)(slots[i] as T) : next;
        };
        return [slots[i] as T, set] as const;
      },
      useRef<T>(initial: T) {
        const i = index++;
        if (!(i in slots)) slots[i] = { current: initial };
        return slots[i] as { current: T };
      },
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), useState: hooks.useState, useRef: hooks.useRef }));

const ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const OTHER = "bcdefabc-defa-4bcd-8efa-bcdefabcdefa";
const RECENT = [{ id: ID, headline: "Fixture tap" }, { id: OTHER, headline: "Other tap" }];

type Element = ReactElement<{ children?: ReactNode; onClick?: () => void; [key: string]: unknown }>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (node === null || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (node === null || typeof node !== "object" || !("props" in node)) return "";
  return text((node as Element).props.children);
}
function button(tree: ReactNode, match: (element: Element) => boolean): Element {
  const found = elements(tree).find((element) => element.type === "button" && match(element));
  expect(found).toBeDefined();
  return found!;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(() => {
  hooks.reset();
  refresh.mockClear();
  fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('{"deleted":1}', { status: 200 }))
    .mockResolvedValue(new Response(null, { status: 404 }));
  vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); });

/**
 * Runs `body` with the global `fetch` lookup made to throw once on demand, so the
 * component's awaited request call rejects. A rejection the component leaves
 * unhandled is absorbed here instead of failing the run; the assertions decide.
 */
async function withRejectingFetchLookup(body: (failNextLookup: () => void) => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "fetch")!;
  let failNext = false;
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    get() {
      if (failNext) {
        failNext = false;
        throw new Error("request failed");
      }
      return fetchMock;
    },
  });
  const listeners = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  const absorb = () => {};
  process.on("unhandledRejection", absorb);
  try {
    await body(() => { failNext = true; });
    await settle();
  } finally {
    process.off("unhandledRejection", absorb);
    for (const listener of listeners) process.on("unhandledRejection", listener);
    Object.defineProperty(globalThis, "fetch", original);
  }
}

describe("settings controls double clicks", () => {
  it("two Remove clicks in the same turn send one DELETE and show no error", async () => {
    const { SettingsControls } = await import("@/components/hub/SettingsControls");
    const render = () => { hooks.begin(); return SettingsControls({ recent: RECENT }); };
    const remove = button(render(), (element) => element.props["data-remove-vote-id"] === ID);
    remove.props.onClick!();
    remove.props.onClick!();
    await settle();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: ID }), credentials: "same-origin" });
    const after = render();
    expect(text(after)).not.toContain("Could not remove that tap.");
    expect(elements(after).some((element) => element.props["data-remove-vote-id"] === ID)).toBe(false);
    expect(elements(after).some((element) => element.props["data-remove-vote-id"] === OTHER)).toBe(true);
  });
  it("Reset sends nothing on the first press, then two Confirm clicks in the same turn send one DELETE and show no error", async () => {
    const { SettingsControls } = await import("@/components/hub/SettingsControls");
    const render = () => { hooks.begin(); return SettingsControls({ recent: RECENT }); };
    const reset = button(render(), (element) => text(element) === "Reset all taste taps");
    reset.props.onClick!();
    reset.props.onClick!();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    const confirm = button(render(), (element) => text(element) === "Confirm reset");
    confirm.props.onClick!();
    confirm.props.onClick!();
    await settle();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }), credentials: "same-origin" });
    const after = render();
    expect(text(after)).not.toContain("Could not reset taste taps.");
    expect(text(after)).toContain("No taps in the last 30 days.");
  });
  it("SC4 when the awaited Remove call rejects, a later Remove still sends exactly one more request, after a failure and after a success", async () => {
    const { SettingsControls } = await import("@/components/hub/SettingsControls");
    const render = () => { hooks.begin(); return SettingsControls({ recent: RECENT }); };
    const removeButton = () => button(render(), (element) => element.props["data-remove-vote-id"] === ID);
    fetchMock.mockReset().mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValueOnce(new Response('{"deleted":1}', { status: 200 }));
    await withRejectingFetchLookup(async (failNextLookup) => {
      failNextLookup();
      removeButton().props.onClick!();
      await settle();
      const sentBefore = fetchMock.mock.calls.length;
      expect(sentBefore).toBeLessThanOrEqual(1);

      const retry = removeButton();
      retry.props.onClick!();
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(sentBefore + 1);
      expect(fetchMock).toHaveBeenLastCalledWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: ID }), credentials: "same-origin" });
      expect(retry.props.disabled).toBe(false);
      expect(text(render())).toContain("Could not remove that tap.");

      removeButton().props.onClick!();
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(sentBefore + 2);
      const after = render();
      expect(text(after)).not.toContain("Could not remove that tap.");
      expect(elements(after).some((element) => element.props["data-remove-vote-id"] === ID)).toBe(false);
    });
  });
  it("SC4 when the awaited confirmed Reset call rejects, a later Confirm reset still sends exactly one more request, after a failure and after a success", async () => {
    const { SettingsControls } = await import("@/components/hub/SettingsControls");
    const render = () => { hooks.begin(); return SettingsControls({ recent: RECENT }); };
    const confirmButton = () => {
      const tree = render();
      if (elements(tree).some((element) => element.type === "button" && text(element) === "Confirm reset")) return button(tree, (element) => text(element) === "Confirm reset");
      button(tree, (element) => text(element) === "Reset all taste taps").props.onClick!();
      return null;
    };
    fetchMock.mockReset().mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValueOnce(new Response('{"deleted":2}', { status: 200 }));
    const pressConfirm = async () => {
      let confirm = confirmButton();
      if (!confirm) {
        await settle();
        confirm = confirmButton();
      }
      expect(confirm).not.toBeNull();
      confirm!.props.onClick!();
      await settle();
      return confirm!;
    };
    await withRejectingFetchLookup(async (failNextLookup) => {
      expect(confirmButton()).toBeNull();
      await settle();
      expect(fetchMock).not.toHaveBeenCalled();
      const first = confirmButton();
      expect(first).not.toBeNull();
      failNextLookup();
      first!.props.onClick!();
      await settle();
      const sentBefore = fetchMock.mock.calls.length;
      expect(sentBefore).toBeLessThanOrEqual(1);

      const retry = await pressConfirm();
      expect(fetchMock).toHaveBeenCalledTimes(sentBefore + 1);
      expect(fetchMock).toHaveBeenLastCalledWith("/api/votes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }), credentials: "same-origin" });
      expect(retry.props.disabled).toBe(false);
      expect(text(render())).toContain("Could not reset taste taps.");

      await pressConfirm();
      expect(fetchMock).toHaveBeenCalledTimes(sentBefore + 2);
      const after = render();
      expect(text(after)).not.toContain("Could not reset taste taps.");
      expect(text(after)).toContain("No taps in the last 30 days.");
    });
  });
});
