import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// S7: the /signin server action never responds faster than the floor, on any
// path, so response time does not reveal whether an address is allowlisted.

const { signInWithOtp, createClientMock } = vi.hoisted(() => {
  const signInWithOtp = vi.fn();
  return {
    signInWithOtp,
    createClientMock: vi.fn(async () => ({ auth: { signInWithOtp } })),
  };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

import { signInAction } from "@/app/signin/actions";
import { NEUTRAL_MESSAGE, SIGN_IN_MIN_RESPONSE_MS } from "@/lib/signin";

const FLOOR = SIGN_IN_MIN_RESPONSE_MS;

function form(email?: string): FormData {
  const data = new FormData();
  if (email !== undefined) data.set("email", email);
  return data;
}

function start(data: FormData) {
  const promise = signInAction({ message: null }, data);
  const state = { settled: false };
  void promise.then(
    () => (state.settled = true),
    () => (state.settled = true),
  );
  return { promise, state };
}

async function expectFloor(data: FormData, extraMs = 0) {
  const { promise, state } = start(data);
  await vi.advanceTimersByTimeAsync(FLOOR + extraMs - 1);
  expect(state.settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await expect(promise).resolves.toEqual({ message: NEUTRAL_MESSAGE });
}

describe("signInAction minimum response time (S7)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.stubEnv("ALLOWED_EMAIL", "owner@example.com");
    vi.stubEnv("APP_ORIGIN", "https://your-app.example.com");
    signInWithOtp.mockResolvedValue({ data: {}, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("uses a floor of about 450 ms", () => {
    expect(FLOOR).toBe(450);
  });

  it("refused address: no Supabase call, still waits the full floor", async () => {
    await expectFloor(form("other@example.com"));
    expect(createClientMock).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("allowed address with an instant Supabase reply: same floor, one OTP call", async () => {
    await expectFloor(form("owner@example.com"));
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it("missing or empty email field: same floor", async () => {
    await expectFloor(form());
    await expectFloor(form(""));
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("Supabase error or exception: same floor, same neutral text", async () => {
    signInWithOtp.mockResolvedValueOnce({ data: null, error: new Error("rate limited") });
    await expectFloor(form("owner@example.com"));

    signInWithOtp.mockRejectedValueOnce(new Error("connection reset"));
    await expectFloor(form("owner@example.com"));

    createClientMock.mockRejectedValueOnce(new Error("env missing"));
    await expectFloor(form("owner@example.com"));
  });

  it("a Supabase call slower than the floor adds no extra delay", async () => {
    signInWithOtp.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ data: {}, error: null }), FLOOR + 150),
        ),
    );
    await expectFloor(form("owner@example.com"), 150);
  });
});
