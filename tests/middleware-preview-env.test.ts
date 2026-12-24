import "next/dist/server/node-environment-baseline";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { middleware } from "../middleware";

/**
 * Unmocked middleware paths when preview env is incomplete (no Supabase mock).
 * Preview should redirect or pass through, never throw.
 */
describe("middleware without full preview env (unmocked Supabase client)", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      "ALLOWED_EMAIL",
      "ALLOWED_X_USER_ID",
      "APP_ORIGIN",
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    ]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("public /signin passes through when all reader and Supabase env is unset", async () => {
    const res = await middleware(
      new NextRequest("https://caughtup-preview.vercel.app/signin"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("protected / redirects to absolute /signin when reader env is unset (no throw)", async () => {
    const preview = "https://caughtup-preview.vercel.app";
    const res = await middleware(new NextRequest(`${preview}/`));
    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toBe(`${preview}/signin`);
    expect(() => new URL(location!)).not.toThrow();
  });

  it("protected path fails closed when reader is configured but Supabase public env is missing", async () => {
    process.env.APP_ORIGIN = "https://caughtup-preview.vercel.app";
    process.env.ALLOWED_EMAIL = "owner@example.com";
    // Deliberately omit NEXT_PUBLIC_SUPABASE_*

    const res = await middleware(
      new NextRequest("https://caughtup-preview.vercel.app/archive"),
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toMatch(/\/signin$/);
  });

  it("fails closed when Supabase env is whitespace-only (preview placeholder)", async () => {
    process.env.APP_ORIGIN = "https://caughtup-preview.vercel.app";
    process.env.ALLOWED_EMAIL = "owner@example.com";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "   ";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "   ";

    const page = await middleware(
      new NextRequest("https://caughtup-preview.vercel.app/archive"),
    );
    expect(page.status).toBe(307);

    const api = await middleware(
      new NextRequest("https://caughtup-preview.vercel.app/api/votes", {
        method: "POST",
      }),
    );
    expect(api.status).toBe(401);
  });
});