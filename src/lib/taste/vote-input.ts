import { SLOTS, type Slot } from "@/lib/editions";

/*
 * Strict parser for the POST /api/votes body (specs/taste-taps.md
 * "POST /api/votes contract"). Exactly four own keys, each with an exact
 * shape. The client never sends a section, user id or story context: the
 * server derives those, so any extra key is refused outright.
 */

export const VOTE_BODY_MAX_BYTES = 1024;
export const VOTE_VALUES = ["more", "less"] as const;
export type VoteValue = (typeof VOTE_VALUES)[number];

export const VOTE_ACTIONS = ["more", "less", "none"] as const;
export type VoteAction = (typeof VOTE_ACTIONS)[number];

export interface ValidatedVoteInput {
  date: string;
  slot: Slot;
  storyKey: string;
  vote: VoteAction;
}

export type ParseVoteInputResult =
  | { ok: true; value: ValidatedVoteInput }
  | { ok: false; error: "invalid_input" };

export const STORY_KEY_PATTERN = /^[a-z0-9-]{1,64}$/;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const EXPECTED_KEYS = ["date", "slot", "storyKey", "vote"] as const;
const INVALID: ParseVoteInputResult = { ok: false, error: "invalid_input" };

function isRealDate(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function isStoryKey(value: unknown): value is string {
  return typeof value === "string" && STORY_KEY_PATTERN.test(value);
}

export function parseVoteInput(input: unknown): ParseVoteInputResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return INVALID;

  // Own keys only, exactly the four expected ones (catches __proto__ / constructor too).
  const keys = Reflect.ownKeys(input);
  if (keys.length !== EXPECTED_KEYS.length) return INVALID;
  for (const key of EXPECTED_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) return INVALID;
  }

  const record = input as Record<string, unknown>;
  const { date, slot, storyKey, vote } = record;

  if (typeof date !== "string" || !isRealDate(date)) return INVALID;
  if (!isOneOf(SLOTS, slot)) return INVALID;
  if (!isStoryKey(storyKey)) return INVALID;
  if (!isOneOf(VOTE_ACTIONS, vote)) return INVALID;

  return { ok: true, value: { date, slot, storyKey, vote } };
}
