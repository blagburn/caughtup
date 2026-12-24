import { describe, expect, it, vi } from "vitest";
import { requestMagicLink } from "@/lib/signin";

const ALLOWED_EMAIL = "owner@example.com";
const APP_ORIGIN = "https://your-app.example.com";
const NEUTRAL_MESSAGE =
  "If that address is on the list, a sign-in link is on its way.";

describe("requestMagicLink (spec AT-2)", () => {
  it("calls signInWithOtp once with normalized email, shouldCreateUser:false, and APP_ORIGIN/auth/callback for exact allowlisted email", async () => {
    const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));

    const res = await requestMagicLink("owner@example.com", {
      allowedEmail: ALLOWED_EMAIL,
      appOrigin: APP_ORIGIN,
      signInWithOtp,
    });

    expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "owner@example.com",
      options: {
        shouldCreateUser: false,
        emailRedirectTo: "https://your-app.example.com/auth/callback",
      },
    });
  });

  it("normalizes '  Owner@Example.com ' and calls signInWithOtp once (AT-2 verbatim)", async () => {
    const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));

    const res = await requestMagicLink("  Owner@Example.com ", {
      allowedEmail: ALLOWED_EMAIL,
      appOrigin: APP_ORIGIN,
      signInWithOtp,
    });

    expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "owner@example.com",
      options: {
        shouldCreateUser: false,
        emailRedirectTo: "https://your-app.example.com/auth/callback",
      },
    });
  });

  it("makes zero Supabase calls and returns identical neutral text for every refused input in AT-2 verbatim plus header-injection variants", async () => {
    const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));
    const refusedInputs: ReadonlyArray<string | null | undefined> = [
      "owner+tag@example.com",
      "owner.dot@example.com",
      "other@example.com",
      "owner@example.com\r\nbcc:x@y.z",
      "a@b.c,owner@example.com",
      "",
      `${"a".repeat(288)}@example.com`, // 300-char input
      "owner@example.com\r\n",
      "\r\nowner@example.com",
      "owner@example.com\nSubject: injected",
      "ow\u0430ner@example.com",
      null,
      undefined,
    ];

    for (const raw of refusedInputs) {
      const res = await requestMagicLink(raw, {
        allowedEmail: ALLOWED_EMAIL,
        appOrigin: APP_ORIGIN,
        signInWithOtp,
      });
      expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    }

    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("swallows Supabase returned errors and thrown exceptions into the identical neutral text", async () => {
    const errorOtp = vi.fn(async () => ({
      data: null,
      error: new Error("rate limit exceeded"),
    }));
    const throwingOtp = vi.fn(async () => {
      throw new Error("upstream connection reset");
    });

    await expect(
      requestMagicLink("owner@example.com", {
        allowedEmail: ALLOWED_EMAIL,
        appOrigin: APP_ORIGIN,
        signInWithOtp: errorOtp,
      }),
    ).resolves.toEqual({ message: NEUTRAL_MESSAGE });

    await expect(
      requestMagicLink("owner@example.com", {
        allowedEmail: ALLOWED_EMAIL,
        appOrigin: APP_ORIGIN,
        signInWithOtp: throwingOtp,
      }),
    ).resolves.toEqual({ message: NEUTRAL_MESSAGE });
  });

  it("fails closed without calling signInWithOtp when ALLOWED_EMAIL or APP_ORIGIN is missing or empty", async () => {
    const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));

    for (const allowedEmail of [undefined, "", "   "]) {
      const res = await requestMagicLink("owner@example.com", {
        allowedEmail,
        appOrigin: APP_ORIGIN,
        signInWithOtp,
      });
      expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    }

    for (const appOrigin of [undefined, "", "   ", "javascript:alert(1)"]) {
      const res = await requestMagicLink("owner@example.com", {
        allowedEmail: ALLOWED_EMAIL,
        appOrigin,
        signInWithOtp,
      });
      expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    }

    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("ignores spoofed Host / X-Forwarded-Host / Origin headers and builds emailRedirectTo strictly from APP_ORIGIN", async () => {
    const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));
    const spoofedHeaders = new Headers({
      host: "evil.example",
      "x-forwarded-host": "evil-xfh.example",
      origin: "https://evil-origin.example",
    });

    const res = await requestMagicLink("owner@example.com", {
      allowedEmail: ALLOWED_EMAIL,
      appOrigin: "https://your-app.example.com/",
      headers: spoofedHeaders,
      signInWithOtp,
    });

    expect(res).toEqual({ message: NEUTRAL_MESSAGE });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "owner@example.com",
      options: {
        shouldCreateUser: false,
        emailRedirectTo: "https://your-app.example.com/auth/callback",
      },
    });
  });
});
