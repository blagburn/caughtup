import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/edition-b.json";
import { validateEditionPayload } from "@/lib/publish/validate";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "generate-edition.mjs");

async function importRunner() {
  return import(path.join(REPO_ROOT, "scripts", "generate-edition.mjs"));
}

describe("generate-edition runner", () => {
  it("dry-run fixture validates (CLI) and prints JSON", () => {
    const res = spawnSync(
      process.execPath,
      [
        SCRIPT,
        "--dry-run",
        "--fixture",
        "tests/fixtures/edition-b.json",
        "--setup",
        "runner/setup.example.json",
      ],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    expect(res.status).toBe(0);
    const edition = JSON.parse(res.stdout);
    expect(edition.schemaVersion).toBe(1);
    expect(edition.style).toBeUndefined();
  });

  it("applySeenStories sets newSince for known keys and strips style", async () => {
    const { applySeenStories } = await importRunner();
    const seen = new Set(["dow-below-50000"]);
    const input = { ...fixture, style: "B" as const };
    const out = applySeenStories(input, seen);
    expect(out.style).toBeUndefined();
    const story = out.sections
      .flatMap((s: { stories: { key: string; newSince?: string }[] }) => s.stories)
      .find((s: { key: string }) => s.key === "dow-below-50000");
    expect(story?.newSince).toBeTruthy();
  });

  it("runner validation accepts fixture without style (parity with server schema)", () => {
    const payload = { ...fixture };
    delete (payload as { style?: string }).style;
    const server = validateEditionPayload(payload as Record<string, unknown>);
    expect(server.ok).toBe(true);
  });

  it("mergeSetupWithRunnerConfig prefers enabled remote sections", async () => {
    const { mergeSetupWithRunnerConfig } = await importRunner();
    const setup = {
      timezone: "America/Chicago",
      sections: [
        { key: "front", title: "Front" },
        { key: "ai", title: "AI" },
        { key: "baseball", title: "Baseball" },
        { key: "faith", title: "Faith" },
      ],
    };
    const remote = {
      schemaVersion: 1,
      timezone: "America/New_York",
      scheduleSlots: ["morning", "midday"],
      styleMode: "auto",
      neverMissHandles: ["@watch"],
      sections: [
        { key: "front", title: "Front", enabled: true, xHandles: [], storyCap: 5 },
        { key: "ai", title: "AI", enabled: false, xHandles: [], storyCap: 4 },
        { key: "baseball", title: "Baseball", enabled: true, xHandles: [], storyCap: 4 },
        { key: "faith", title: "Faith", enabled: true, xHandles: [], storyCap: 4 },
        { key: "markets", title: "Markets", enabled: true, xHandles: [], storyCap: 4 },
        { key: "people", title: "People", enabled: true, xHandles: [], storyCap: 4 },
      ],
    };
    const merged = mergeSetupWithRunnerConfig(setup, remote);
    expect(merged.setup.timezone).toBe("America/New_York");
    expect(merged.setup.sections.map((s: { key: string }) => s.key)).not.toContain("ai");
    expect(merged.remote?.scheduleSlots).toContain("midday");
  });

  it("buildLlmRequest shapes differ by provider", async () => {
    const { buildLlmRequest } = await importRunner();
    const sys = "system";
    const user = "user";
    const xai = buildLlmRequest("xai", "grok-3-latest", sys, user);
    expect(xai.url).toContain("x.ai");
    expect(xai.body).toMatchObject({ response_format: { type: "json_object" } });

    const openai = buildLlmRequest("openai", "gpt-4o", sys, user);
    expect(openai.url).toContain("openai.com");

    const anthropic = buildLlmRequest("anthropic", "claude-sonnet-4-20250514", sys, user);
    expect(anthropic.url).toContain("anthropic.com");
    expect(anthropic.body).toMatchObject({ max_tokens: 8192 });
    expect(anthropic.headers?.["anthropic-version"]).toBeTruthy();
  });

  it("redactSecrets removes bearer and key-like tokens from logs", async () => {
    const { redactSecrets } = await importRunner();
    const token = "a".repeat(64);
    const sample = `Authorization: Bearer ${token} and sk-${"x".repeat(24)}`;
    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain(token);
    expect(redacted).toContain("[REDACTED]");
  });

  it("mergeSeenAfterPublish unions keys", async () => {
    const { mergeSeenAfterPublish, collectStoryKeys } = await importRunner();
    const keys = collectStoryKeys(fixture);
    expect(keys.length).toBeGreaterThan(0);
    const merged = mergeSeenAfterPublish(new Set(["existing-key"]), fixture);
    expect(merged).toContain("existing-key");
    expect(merged).toContain(keys[0]);
    expect(merged).toEqual([...merged].sort());
  });

  it("sanitizeEditionStrings removes C0 control characters", async () => {
    const { sanitizeEditionStrings } = await importRunner();
    const dirty = { headline: "Hello\u0007world" };
    const clean = sanitizeEditionStrings(dirty);
    expect(clean).toEqual({ headline: "Helloworld" });
  });

  it("validateRunnerEdition rejects style field", async () => {
    const { validateRunnerEdition } = await import(
      path.join(REPO_ROOT, "scripts", "edition-runner-validate.mjs")
    );
    const payload = { ...fixture, style: "B" };
    const result = validateRunnerEdition(payload as Record<string, unknown>);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i: { path: string }) => i.path === "/style")).toBe(true);
    }
  });
});