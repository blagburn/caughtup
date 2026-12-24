/*
 * Strict parser for the DELETE /api/votes body (specs/hub-settings.md
 * "DELETE /api/votes"). Exactly one own key: `id` with a canonical
 * hyphenated UUID, or `all` with the boolean `true`. The client never sends a
 * user id; any extra key is refused outright.
 */

export type VoteDeleteInput = { id: string } | { all: true };

export type ParseVoteDeleteInputResult =
  | { ok: true; value: VoteDeleteInput }
  | { ok: false; error: "invalid_body" };

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const INVALID: ParseVoteDeleteInputResult = { ok: false, error: "invalid_body" };

export function parseVoteDeleteInput(input: unknown): ParseVoteDeleteInputResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return INVALID;

  // Own keys only, exactly one (catches __proto__ / constructor too).
  const keys = Reflect.ownKeys(input);
  if (keys.length !== 1) return INVALID;
  const [key] = keys;
  const record = input as Record<string, unknown>;

  if (key === "id") {
    const id = record.id;
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) return INVALID;
    return { ok: true, value: { id } };
  }
  if (key === "all") {
    if (record.all !== true) return INVALID;
    return { ok: true, value: { all: true } };
  }
  return INVALID;
}
