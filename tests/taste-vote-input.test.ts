import { describe, expect, it } from "vitest";
import {
  parseVoteInput,
  VOTE_ACTIONS,
  VOTE_BODY_MAX_BYTES,
  VOTE_VALUES,
} from "@/lib/taste/vote-input";

const VALID_BASE = {
  date: "2026-11-24",
  slot: "morning",
  storyKey: "stocks-close-nov19",
  vote: "more",
} as const;

describe("parseVoteInput (specs/taste-taps.md I1-I2)", () => {
  it("I1: parses valid bodies for each vote value, both slots, leap dates, and hyphenated keys including s1--", () => {
    expect(VOTE_BODY_MAX_BYTES).toBe(1024);
    expect(VOTE_VALUES).toEqual(["more", "less"]);
    expect(VOTE_ACTIONS).toEqual(["more", "less", "none"]);

    for (const vote of ["more", "less", "none"] as const) {
      const result = parseVoteInput({ ...VALID_BASE, vote });
      expect(result, vote).toEqual({
        ok: true,
        value: { ...VALID_BASE, vote },
      });
    }

    for (const slot of ["morning", "evening"] as const) {
      const result = parseVoteInput({ ...VALID_BASE, slot });
      expect(result, slot).toEqual({
        ok: true,
        value: { ...VALID_BASE, slot },
      });
    }

    // Leap day and boundary / consecutive / trailing hyphen keys per ^[a-z0-9-]{1,64}$
    for (const storyKey of ["a", "s1--", "story-key-", "a".repeat(64)]) {
      const result = parseVoteInput({
        date: "2024-02-29",
        slot: "evening",
        storyKey,
        vote: "less",
      });
      expect(result, storyKey).toEqual({
        ok: true,
        value: {
          date: "2024-02-29",
          slot: "evening",
          storyKey,
          vote: "less",
        },
      });
    }
  });

  it("I2: rejects missing keys, extra keys including __proto__/constructor, invalid vote/slot/date/storyKey, injection strings, and non-objects", () => {
    const protoExtra = JSON.parse(
      '{"date":"2026-11-24","slot":"morning","storyKey":"s1","vote":"more","__proto__":{"polluted":true}}',
    ) as unknown;

    const constructorExtra = JSON.parse(
      '{"date":"2026-11-24","slot":"morning","storyKey":"s1","vote":"more","constructor":"x"}',
    ) as unknown;

    const invalidCases: ReadonlyArray<[string, unknown]> = [
      // Missing keys
      ["missing date", { slot: "morning", storyKey: "s1", vote: "more" }],
      ["missing slot", { date: "2026-11-24", storyKey: "s1", vote: "more" }],
      ["missing storyKey", { date: "2026-11-24", slot: "morning", vote: "more" }],
      ["missing vote", { date: "2026-11-24", slot: "morning", storyKey: "s1" }],

      // Extra keys
      ["extra userId", { ...VALID_BASE, userId: "11111111-1111-4111-8111-111111111111" }],
      ["extra section", { ...VALID_BASE, section: "ai" }],
      ["extra __proto__", protoExtra],
      ["extra constructor", constructorExtra],

      // Bad vote values
      ["vote MORE", { ...VALID_BASE, vote: "MORE" }],
      ["vote up", { ...VALID_BASE, vote: "up" }],
      ["vote empty", { ...VALID_BASE, vote: "" }],
      ["vote null", { ...VALID_BASE, vote: null }],
      ["vote number", { ...VALID_BASE, vote: 1 }],
      ["vote array", { ...VALID_BASE, vote: ["more"] }],
      ["vote trailing space", { ...VALID_BASE, vote: "more " }],

      // Bad slot values
      ["slot noon", { ...VALID_BASE, slot: "noon" }],
      ["slot MORNING", { ...VALID_BASE, slot: "MORNING" }],
      ["slot null", { ...VALID_BASE, slot: null }],

      // Bad date values
      ["date 2026-02-30", { ...VALID_BASE, date: "2026-02-30" }],
      ["date 2025-02-29 (non-leap)", { ...VALID_BASE, date: "2025-02-29" }],
      ["date with timestamp", { ...VALID_BASE, date: "2026-11-24T00:00" }],
      ["date path traversal", { ...VALID_BASE, date: "../../x" }],
      ["date empty", { ...VALID_BASE, date: "" }],
      ["date number", { ...VALID_BASE, date: 20261124 }],

      // Bad storyKey values (injection, charset, length, unicode look-alike)
      ["storyKey uppercase", { ...VALID_BASE, storyKey: "Stocks-Close" }],
      ["storyKey space", { ...VALID_BASE, storyKey: "stocks close" }],
      ["storyKey single quote", { ...VALID_BASE, storyKey: "s1'" }],
      ["storyKey semicolon", { ...VALID_BASE, storyKey: "s1;" }],
      ["storyKey percent-27", { ...VALID_BASE, storyKey: "%27" }],
      ["storyKey script tag", { ...VALID_BASE, storyKey: "<script>" }],
      ["storyKey 65 chars", { ...VALID_BASE, storyKey: "a".repeat(65) }],
      ["storyKey empty", { ...VALID_BASE, storyKey: "" }],
      ["storyKey unicode look-alike (Cyrillic a)", { ...VALID_BASE, storyKey: "st\u0430ry" }],
      ["storyKey unicode hyphen", { ...VALID_BASE, storyKey: "s1\u2010a" }],
      ["storyKey SQL injection", { ...VALID_BASE, storyKey: "s1' OR '1'='1" }],
      ["storyKey underscore", { ...VALID_BASE, storyKey: "story_1" }],
      ["storyKey newline", { ...VALID_BASE, storyKey: "story-1\n" }],
      ["storyKey non-string", { ...VALID_BASE, storyKey: 123 }],

      // Non-object top-level inputs
      ["top-level array", []],
      ["top-level string", "more"],
      ["top-level number", 42],
      ["top-level null", null],
      ["top-level undefined", undefined],
      ["top-level boolean", true],
    ];

    for (const [label, payload] of invalidCases) {
      expect(parseVoteInput(payload), label).toEqual({
        ok: false,
        error: "invalid_input",
      });
    }
  });
});
