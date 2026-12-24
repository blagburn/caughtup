import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSignInWithOtp, mockCreateClient } = vi.hoisted(() => {
  const signInWithOtp = vi.fn();
  return {
    mockSignInWithOtp: signInWithOtp,
    mockCreateClient: vi.fn(async () => ({
      auth: { signInWithOtp },
    })),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: mockCreateClient,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    getAll: () => [],
    set: vi.fn(),
  })),
}));

import { signInAction } from "@/app/signin/actions";
import SignInPage from "@/app/signin/page";
import { NEUTRAL_MESSAGE } from "@/lib/signin";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SIGNIN_PAGE_PATH = path.join(REPO_ROOT, "src", "app", "signin", "page.tsx");
const GOOGLE_BUTTON_PATH = path.join(
  REPO_ROOT,
  "src",
  "app",
  "signin",
  "google-button.tsx",
);
const SIGNIN_FORM_PATH = path.join(
  REPO_ROOT,
  "src",
  "app",
  "signin",
  "signin-form.tsx",
);

const ERROR_SENTENCES = {
  not_allowed: "That account can't sign in to caughtUp.",
  failed: "Sign-in didn't finish. Try again.",
  unavailable:
    "X sign-in isn't available right now. Use the email link below.",
} as const;

/** React's text escaping so expectations can be written as plain text. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

async function renderSignIn(
  searchParams: Record<string, string | string[] | undefined> = {},
): Promise<string> {
  const element = await SignInPage({
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(element);
}

describe("/signin page (spec C, AT-G2, AT-G3, AT-G4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ALLOWED_X_USER_ID", "4242424242");
    vi.stubEnv("ALLOWED_EMAIL", "owner@example.com");
    vi.stubEnv("APP_ORIGIN", "https://your-app.example.com");
    mockSignInWithOtp.mockResolvedValue({ data: {}, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders masthead, X button primary, no Google by default, divider, and email form (spec C, AT-X3)", async () => {
    const html = await renderSignIn();

    expect(html).toContain(">caughtUp<");
    expect(html).toContain(esc("Sign in to read today's edition."));
    expect(html).toContain('href="/demo"');
    expect(html).toContain(esc("Preview a live demo edition →"));
    expect(html).not.toContain("Sign in with a one-time link.");

    expect(html).toMatch(
      /<a\b[^>]*href="\/auth\/x"[^>]*>[\s\S]*?Sign in with X[\s\S]*?<\/a>/,
    );
    expect(html).not.toContain('href="/auth/google"');

    expect(html).toContain("Or email me a link");
    expect(html).toContain("<form");
    expect(html).toMatch(/<input\b[^>]*name="email"/);
    expect(html).toMatch(/<input\b[^>]*type="email"/);
    expect(html).toContain("Send sign-in link");

    const xIdx = html.indexOf('href="/auth/x"');
    const dividerIdx = html.indexOf("Or email me a link");
    const formIdx = html.indexOf("<form");
    expect(xIdx).toBeGreaterThan(-1);
    expect(xIdx).toBeLessThan(dividerIdx);
    expect(dividerIdx).toBeLessThan(formIdx);

    // No error sentence rendered by default
    for (const sentence of Object.values(ERROR_SENTENCES)) {
      expect(html).not.toContain(esc(sentence));
    }
  });

  it("shows Google button only when ALLOW_GOOGLE_SIGNIN=true", async () => {
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    const html = await renderSignIn();
    expect(html).toContain('href="/auth/google"');
    expect(html).toContain('href="/auth/x"');
  });

  it("keeps the email form wired to signInAction with unchanged neutral message behaviour (AT-G3)", async () => {
    const formSource = readFileSync(SIGNIN_FORM_PATH, "utf8");
    expect(formSource).toContain("signInAction");
    expect(formSource).toContain("useActionState");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      for (const email of ["owner@example.com", "other@example.com"]) {
        const fd = new FormData();
        fd.set("email", email);
        const pending = signInAction({ message: null }, fd);
        await vi.advanceTimersByTimeAsync(500);
        await expect(pending).resolves.toEqual({ message: NEUTRAL_MESSAGE });
      }
      expect(mockSignInWithOtp).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders exactly the one fixed sentence for each valid ?error= code (spec C.1)", async () => {
    for (const [code, sentence] of Object.entries(ERROR_SENTENCES)) {
      const html = await renderSignIn({ error: code });

      expect(html, code).toContain(esc(sentence));
      for (const [otherCode, otherSentence] of Object.entries(ERROR_SENTENCES)) {
        if (otherCode !== code) {
          expect(html, `${code} must not show ${otherCode}`).not.toContain(
            esc(otherSentence),
          );
        }
      }
    }
  });

  it("renders no error text and reflects nothing for ?error=<script>, array ?error=not_allowed&error=x, and 5 kB values (AT-G4)", async () => {
    const baseline = await renderSignIn({});

    const badParams: ReadonlyArray<
      [label: string, value: string | string[], forbiddenSubstring: string]
    > = [
      ["script tag", "<script>alert(1)</script>", "alert(1)"],
      ["repeated param array", ["not_allowed", "x"], "That account"],
      ["5 kB value", "Z".repeat(5120), "ZZZZZZZZ"],
      ["unknown code", "custom_untrusted_code", "custom_untrusted_code"],
    ];

    for (const [label, value, forbidden] of badParams) {
      const html = await renderSignIn({ error: value });

      expect(html, label).toBe(baseline);
      expect(html, label).not.toContain("<script>alert(1)</script>");
      expect(html, label).not.toContain("&lt;script");
      expect(html, label).not.toContain(forbidden);
      for (const sentence of Object.values(ERROR_SENTENCES)) {
        expect(html, label).not.toContain(esc(sentence));
      }
    }
  });

  it("uses a plain anchor (never next/link) and no dangerouslySetInnerHTML in the sign-in lane (spec C.2)", () => {
    for (const filePath of [SIGNIN_PAGE_PATH, GOOGLE_BUTTON_PATH]) {
      const source = readFileSync(filePath, "utf8");
      expect(source, filePath).not.toMatch(/from\s+["']next\/link["']/);
      expect(source, filePath).not.toContain("dangerouslySetInnerHTML");
    }
  });
});
