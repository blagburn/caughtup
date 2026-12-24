import { describe, expect, it } from "vitest";

const ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
describe("parseVoteDeleteInput", () => {
  it("DI1 accepts only a canonical UUID id or all true", async () => {
    const { parseVoteDeleteInput } = await import("@/lib/taste/vote-delete-input");
    for (const body of [{ id: ID }, { id: ID.toUpperCase() }, { all: true }]) {
      expect(parseVoteDeleteInput(body)).toEqual({ ok: true, value: body });
    }
    const bad: unknown[] = [{}, { id: ID, all: true }, { all: false }, { all: "true" }, { all: 1 }, { id: "1" }, { id: "not-a-uuid" }, { id: ID, user_id: "other-id" }, [], null, "x", 1, true, undefined, { id: ` ${ID} ` }, { id: `{${ID}}` }, { id: null }, { id: 1 }, { all: true, extra: 1 }, { id: ID, extra: 1 }, JSON.parse(`{"id":"${ID}","__proto__":{}}`)];
    for (const body of bad) expect(parseVoteDeleteInput(body), JSON.stringify(body)).toEqual({ ok: false, error: "invalid_body" });
  });
  it("DI2 rejects a UUID with a trailing suffix, a leading prefix or extra hex characters", async () => {
    const { parseVoteDeleteInput } = await import("@/lib/taste/vote-delete-input");
    const bad = [`${ID}x`, `${ID}-1`, `${ID}\n`, `x${ID}`, `0${ID}`, `${ID}0`, `${ID}abc`, `abc${ID}`, `${ID}${ID}`, `${ID}\u0000`];
    for (const id of bad) expect(parseVoteDeleteInput({ id }), JSON.stringify(id)).toEqual({ ok: false, error: "invalid_body" });
    expect(parseVoteDeleteInput({ id: ID })).toEqual({ ok: true, value: { id: ID } });
  });
});
