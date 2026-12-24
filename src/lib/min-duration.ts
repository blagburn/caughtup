/**
 * Runs `work` and does not settle before `minMs` has elapsed since the call,
 * whether `work` resolves or rejects. Used to flatten the timing difference
 * between a refused sign-in (no network call) and an allowed one (a Supabase
 * round trip), so response time does not reveal whether an address is on the
 * allowlist.
 */
export async function withMinimumDuration<T>(
  work: () => Promise<T>,
  minMs: number,
): Promise<T> {
  const started = Date.now();
  try {
    return await work();
  } finally {
    const remaining = minMs - (Date.now() - started);
    if (remaining > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, remaining));
    }
  }
}
