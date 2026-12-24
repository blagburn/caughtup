/*
 * Fixed-window rate limits for POST /api/editions (specs/publish-rate-limit.md A)
 * and POST /api/votes (specs/taste-cleanup.md 4).
 *
 * Each limiter allows at most `limit` requests per client IP per `windowMs`,
 * with its own buckets, so one route never uses up another's budget.
 * Counters live in this server instance's memory: best effort, reset on a cold
 * start, no DB and no extra service. Each bucket map is capped at
 * MAX_TRACKED_KEYS so a flood of distinct IPs cannot grow memory without bound.
 * Nothing request-derived is logged.
 */

export const PUBLISH_RATE_LIMIT = 10;
export const PUBLISH_RATE_WINDOW_MS = 60_000;
export const VOTE_RATE_LIMIT = 60;
export const VOTE_RATE_WINDOW_MS = 60_000;
export const MAX_TRACKED_KEYS = 5_000;
const MAX_KEY_LENGTH = 64;
const UNKNOWN_CLIENT = "unknown";

interface Bucket {
  windowStart: number;
  count: number;
}

export type RateLimitResult =
  | { limited: false }
  | { limited: true; retryAfterSeconds: number };

interface FixedWindowLimiter {
  check(headers: Headers): RateLimitResult;
  reset(clock: (() => number) | null): void;
  size(): number;
}

function cleanKey(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed.slice(0, MAX_KEY_LENGTH);
}

/** `x-real-ip` (set by Vercel), else the first `x-forwarded-for` entry, else one shared bucket. */
export function clientKey(headers: Headers): string {
  return (
    cleanKey(headers.get("x-real-ip")) ??
    cleanKey(headers.get("x-forwarded-for")?.split(",")[0]) ??
    UNKNOWN_CLIENT
  );
}

function createFixedWindowLimiter(
  limit: number,
  windowMs: number,
  maxKeys: number,
): FixedWindowLimiter {
  const buckets = new Map<string, Bucket>();
  let now: () => number = () => Date.now();

  function makeRoom(at: number): void {
    if (buckets.size < maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (at - bucket.windowStart >= windowMs) buckets.delete(key);
    }
    if (buckets.size < maxKeys) return;
    // Still full: evict the oldest insertion (Map keeps insertion order).
    const oldest = buckets.keys().next();
    if (!oldest.done) buckets.delete(oldest.value);
  }

  return {
    check(headers) {
      const key = clientKey(headers);
      const at = now();
      const current = buckets.get(key);

      if (current === undefined || at - current.windowStart >= windowMs) {
        if (current !== undefined) buckets.delete(key);
        makeRoom(at);
        buckets.set(key, { windowStart: at, count: 1 });
        return { limited: false };
      }

      if (current.count >= limit) {
        const msLeft = windowMs - (at - current.windowStart);
        return { limited: true, retryAfterSeconds: Math.max(1, Math.ceil(msLeft / 1000)) };
      }

      current.count += 1;
      return { limited: false };
    },
    reset(clock) {
      buckets.clear();
      now = clock ?? (() => Date.now());
    },
    size() {
      return buckets.size;
    },
  };
}

const publishLimiter = createFixedWindowLimiter(
  PUBLISH_RATE_LIMIT,
  PUBLISH_RATE_WINDOW_MS,
  MAX_TRACKED_KEYS,
);
const voteLimiter = createFixedWindowLimiter(VOTE_RATE_LIMIT, VOTE_RATE_WINDOW_MS, MAX_TRACKED_KEYS);

/** Counts this request against its client's publish window and says whether it is over the limit. */
export function checkPublishRateLimit(headers: Headers): RateLimitResult {
  return publishLimiter.check(headers);
}

/** Test seam: clears every publish bucket and optionally swaps the clock (null restores Date.now). */
export function resetPublishRateLimitForTests(clock: (() => number) | null = null): void {
  publishLimiter.reset(clock);
}

/** Test seam: how many publish buckets are tracked. */
export function trackedPublishRateLimitKeysForTests(): number {
  return publishLimiter.size();
}

/** Counts this request against its client's vote window and says whether it is over the limit. */
export function checkVoteRateLimit(headers: Headers): RateLimitResult {
  return voteLimiter.check(headers);
}

/** Test seam: clears every vote bucket and optionally swaps the clock (null restores Date.now). */
export function resetVoteRateLimitForTests(clock: (() => number) | null = null): void {
  voteLimiter.reset(clock);
}
