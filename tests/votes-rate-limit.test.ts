import { beforeEach, describe, expect, it } from "vitest";
import {
  checkVoteRateLimit,
  MAX_TRACKED_KEYS,
  resetVoteRateLimitForTests,
  VOTE_RATE_LIMIT,
  VOTE_RATE_WINDOW_MS,
} from "@/lib/publish/rate-limit";

describe("vote fixed-window limiter", () => {
  let clock = 1_000_000;

  beforeEach(() => {
    clock = 1_000_000;
    resetVoteRateLimitForTests(() => clock);
  });

  it("R1: exposes 60 votes per 60000 ms and limits request 61", () => {
    expect(VOTE_RATE_LIMIT).toBe(60);
    expect(VOTE_RATE_WINDOW_MS).toBe(60_000);
    const headers = new Headers({ "x-real-ip": "203.0.113.1" });
    for (let i = 0; i < 60; i++) {
      expect(checkVoteRateLimit(headers)).toEqual({ limited: false });
    }
    expect(checkVoteRateLimit(headers)).toEqual({ limited: true, retryAfterSeconds: 60 });
  });

  it("R3: rounds seconds up, keeps at least one second, and permits the window boundary", () => {
    const headers = new Headers({ "x-real-ip": "203.0.113.2" });
    for (let i = 0; i < 60; i++) checkVoteRateLimit(headers);
    clock += 1_001;
    expect(checkVoteRateLimit(headers)).toEqual({ limited: true, retryAfterSeconds: 59 });
    clock = 1_059_999;
    expect(checkVoteRateLimit(headers)).toEqual({ limited: true, retryAfterSeconds: 1 });
    clock++;
    expect(checkVoteRateLimit(headers)).toEqual({ limited: false });
  });

  it("R7: vote bucket map stays within MAX_TRACKED_KEYS during a distinct-IP flood", () => {
    const headers = Array.from({ length: MAX_TRACKED_KEYS + 250 }, (_, i) =>
      new Headers({ "x-real-ip": `10.0.${Math.floor(i / 256)}.${i % 256}` }),
    );
    const sizes: number[] = [];
    const originalSet = Map.prototype.set;
    Map.prototype.set = function <K, V>(this: Map<K, V>, key: K, value: V) {
      originalSet.call(this, key, value);
      sizes.push(this.size);
      return this;
    };
    try {
      for (const header of headers) checkVoteRateLimit(header);
    } finally {
      Map.prototype.set = originalSet;
    }
    expect(sizes.length).toBeGreaterThanOrEqual(MAX_TRACKED_KEYS + 250);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
  });
});
