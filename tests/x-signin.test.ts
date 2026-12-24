import { createServerClient } from "@supabase/ssr";
import { describe, expect, it } from "vitest";
import {
  buildXOAuthParams,
  isSupabaseXAuthorizeUrl,
} from "@/lib/x-signin";
import { signinErrorMessage } from "@/lib/signin";

const APP_ORIGIN = "https://your-app.example.com";
const SUPABASE_URL = "https://example.supabase.co";
const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const FLOW_ID = "0123456789abcdef0123456789abcdef";
const CALLBACK_URL = `${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`;
const LOCAL_CALLBACK_URL = `http://127.0.0.1:3000/auth/callback?sb_flow_id=${FLOW_ID}`;

function buildAuthorizeUrl(
  base: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

describe("buildXOAuthParams (spec A.3, AT-X1)", () => {
  it("returns exact X OAuth params with redirectTo=origin+/auth/callback, skipBrowserRedirect=true, and no extra keys", () => {
    const params = buildXOAuthParams(APP_ORIGIN);

    expect(params).toEqual({
      provider: "x",
      options: {
        redirectTo: `${APP_ORIGIN}/auth/callback`,
        skipBrowserRedirect: true,
      },
    });
    expect(Object.keys(params).sort()).toEqual(["options", "provider"]);
    expect(Object.keys(params.options).sort()).toEqual([
      "redirectTo",
      "skipBrowserRedirect",
    ]);
  });

  it("uses the given origin directly with no login_hint, prompt, scopes, or queryParams", () => {
    const prodOrigin = "https://your-app.example.com";
    const params = buildXOAuthParams(prodOrigin);

    expect(params).toEqual({
      provider: "x",
      options: {
        redirectTo: `${prodOrigin}/auth/callback`,
        skipBrowserRedirect: true,
      },
    });
    expect("queryParams" in params.options).toBe(false);
    expect("scopes" in params.options).toBe(false);
  });
});

describe("isSupabaseXAuthorizeUrl (spec A.4, AT-X4)", () => {
  it("accepts a valid HTTPS Supabase authorize URL with provider=x, exact redirect_to, and PKCE params", () => {
    const validUrl = buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
      provider: "x",
      redirect_to: CALLBACK_URL,
      code_challenge: "pkce-challenge-value",
      code_challenge_method: "s256",
    });

    expect(isSupabaseXAuthorizeUrl(validUrl, SUPABASE_URL, APP_ORIGIN)).toBe(
      true,
    );
  });

  it("allows http: only when NEXT_PUBLIC_SUPABASE_URL itself is http:, and refuses http: downgrade for https: Supabase URL", () => {
    const localAuthorizeUrl = buildAuthorizeUrl(
      `${LOCAL_SUPABASE_URL}/auth/v1/authorize`,
      {
        provider: "x",
        redirect_to: LOCAL_CALLBACK_URL,
        code_challenge: "pkce-challenge-value",
      },
    );
    expect(
      isSupabaseXAuthorizeUrl(
        localAuthorizeUrl,
        LOCAL_SUPABASE_URL,
        "http://127.0.0.1:3000",
      ),
    ).toBe(true);

    const downgradedUrl = buildAuthorizeUrl(
      "http://example.supabase.co/auth/v1/authorize",
      {
        provider: "x",
        redirect_to: CALLBACK_URL,
      },
    );
    expect(
      isSupabaseXAuthorizeUrl(downgradedUrl, SUPABASE_URL, APP_ORIGIN),
    ).toBe(false);
  });

  it("refuses every unsafe host, userinfo, path, provider, redirect_to, scheme, and non-URL case in AT-X4 verbatim", () => {
    const callbackUrl = CALLBACK_URL;
    const refusedUrls: ReadonlyArray<[label: string, candidate: string]> = [
      [
        "other host",
        buildAuthorizeUrl("https://evil.example/auth/v1/authorize", {
          provider: "x",
          redirect_to: callbackUrl,
        }),
      ],
      [
        "look-alike host",
        buildAuthorizeUrl(
          "https://example.supabase.co.evil.example/auth/v1/authorize",
          {
            provider: "x",
            redirect_to: callbackUrl,
          },
        ),
      ],
      [
        "userinfo (username only)",
        buildAuthorizeUrl(
          "https://x@example.supabase.co/auth/v1/authorize",
          {
            provider: "x",
            redirect_to: callbackUrl,
          },
        ),
      ],
      [
        "userinfo (username and password)",
        buildAuthorizeUrl(
          "https://x:y@example.supabase.co/auth/v1/authorize",
          {
            provider: "x",
            redirect_to: callbackUrl,
          },
        ),
      ],
      [
        "wrong path /auth/v1/authorizeX",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorizeX`, {
          provider: "x",
          redirect_to: callbackUrl,
        }),
      ],
      [
        "wrong path /auth/v1/token",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/token`, {
          provider: "x",
          redirect_to: callbackUrl,
        }),
      ],
      [
        "wrong path trailing slash /auth/v1/authorize/",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize/`, {
          provider: "x",
          redirect_to: callbackUrl,
        }),
      ],
      [
        "wrong provider=github",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
          provider: "github",
          redirect_to: callbackUrl,
        }),
      ],
      [
        "missing provider",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
          redirect_to: callbackUrl,
        }),
      ],
      [
        "redirect_to of another origin",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
          provider: "x",
          redirect_to: "https://evil.example/auth/callback",
        }),
      ],
      [
        "redirect_to with next=//evil.com",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
          provider: "x",
          redirect_to: `${APP_ORIGIN}/auth/callback?next=//evil.com`,
        }),
      ],
      [
        "missing redirect_to",
        buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
          provider: "x",
        }),
      ],
      ["javascript: scheme", "javascript:alert(1)"],
      ["empty string", ""],
      ["non-URL string", "not a url"],
      [
        "relative path",
        `/auth/v1/authorize?provider=x&redirect_to=${encodeURIComponent(callbackUrl)}`,
      ],
    ];

    for (const [label, candidate] of refusedUrls) {
      expect(
        isSupabaseXAuthorizeUrl(candidate, SUPABASE_URL, APP_ORIGIN),
        label,
      ).toBe(false);
    }
  });

  it("still accepts legacy provider=twitter on authorize URLs (Supabase deprecated provider)", () => {
    const legacyUrl = buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
      provider: "twitter",
      redirect_to: CALLBACK_URL,
    });
    expect(isSupabaseXAuthorizeUrl(legacyUrl, SUPABASE_URL, APP_ORIGIN)).toBe(
      true,
    );
  });

  it("fails closed when supabaseUrl or appOrigin is missing or invalid", () => {
    const validUrl = buildAuthorizeUrl(`${SUPABASE_URL}/auth/v1/authorize`, {
      provider: "x",
      redirect_to: CALLBACK_URL,
    });

    expect(isSupabaseXAuthorizeUrl(validUrl, "", APP_ORIGIN)).toBe(false);
    expect(isSupabaseXAuthorizeUrl(validUrl, "not-a-url", APP_ORIGIN)).toBe(
      false,
    );
    expect(isSupabaseXAuthorizeUrl(validUrl, "ftp://example.com", APP_ORIGIN)).toBe(
      false,
    );
    expect(isSupabaseXAuthorizeUrl(validUrl, SUPABASE_URL, "")).toBe(false);
    expect(isSupabaseXAuthorizeUrl(validUrl, SUPABASE_URL, "not-a-url")).toBe(
      false,
    );
  });
});

describe("signinErrorMessage (spec C.1, AT-X2, AT-X4)", () => {
  it("maps the three locked error codes to their exact fixed sentences", () => {
    expect(signinErrorMessage("not_allowed")).toBe(
      "That account can't sign in to caughtUp.",
    );
    expect(signinErrorMessage("failed")).toBe(
      "Sign-in didn't finish. Try again.",
    );
    expect(signinErrorMessage("unavailable")).toBe(
      "X sign-in isn't available right now. Use the email link below.",
    );
  });

  it("returns null for unknown, array, oversized, XSS, and Object.prototype keys", () => {
    const invalidCodes: ReadonlyArray<string | string[] | null | undefined> = [
      undefined,
      null,
      "",
      "unknown",
      "NOT_ALLOWED",
      "not_allowed ",
      "<script>alert(1)</script>",
      ["not_allowed", "x"],
      ["not_allowed"],
      "a".repeat(5120),
      "toString",
      "constructor",
      "__proto__",
      "valueOf",
    ];

    for (const code of invalidCodes) {
      expect(signinErrorMessage(code), String(code)).toBeNull();
    }
  });
});

describe("isSupabaseXAuthorizeUrl raw-string checks (fix round 1, F3)", () => {
  // Each refused input below differs from the accepted URL only in its raw
  // spelling; WHATWG URL parsing would normalize most of them back to it.
  const HOST = "example.supabase.co";
  const QUERY = `?provider=x&redirect_to=${encodeURIComponent(CALLBACK_URL)}`;
  const VALID = `https://${HOST}/auth/v1/authorize${QUERY}`;

  function expectRefused(cases: ReadonlyArray<[label: string, candidate: string]>) {
    for (const [label, candidate] of cases) {
      expect(
        isSupabaseXAuthorizeUrl(candidate, SUPABASE_URL, APP_ORIGIN),
        label,
      ).toBe(false);
    }
  }

  it("still accepts the canonical authorize URL and the local http one", () => {
    expect(isSupabaseXAuthorizeUrl(VALID, SUPABASE_URL, APP_ORIGIN)).toBe(true);
    expect(
      isSupabaseXAuthorizeUrl(
        `${VALID}&code_challenge=abc-_.~123&code_challenge_method=s256`,
        SUPABASE_URL,
        APP_ORIGIN,
      ),
    ).toBe(true);
    expect(
      isSupabaseXAuthorizeUrl(
        `${LOCAL_SUPABASE_URL}/auth/v1/authorize?provider=x&redirect_to=${encodeURIComponent(LOCAL_CALLBACK_URL)}`,
        LOCAL_SUPABASE_URL,
        "http://127.0.0.1:3000",
      ),
    ).toBe(true);
  });

  it("accepts the authorize URL the real @supabase/ssr client builds (no network call)", async () => {
    for (const [supabaseUrl, appOrigin] of [
      [SUPABASE_URL, APP_ORIGIN],
      [LOCAL_SUPABASE_URL, "http://127.0.0.1:3000"],
    ] as const) {
      const client = createServerClient(supabaseUrl, "sb_publishable_dummy", {
        auth: { experimental: { appendPkceFlowIdToRedirects: true } },
        cookies: { getAll: () => [], setAll: () => {} },
      });
      const { data, error } = await client.auth.signInWithOAuth(
        buildXOAuthParams(appOrigin),
      );

      expect(error, supabaseUrl).toBeNull();
      expect(
        isSupabaseXAuthorizeUrl(data.url, supabaseUrl, appOrigin),
        supabaseUrl,
      ).toBe(true);
    }
  });

  it("refuses any character outside printable ASCII (0x21-0x7e)", () => {
    expectRefused([
      ["leading space", ` ${VALID}`],
      ["trailing space", `${VALID} `],
      ["space in query", `${VALID}&x=a b`],
      ["tab in host", `https://example.supa\tbase.co/auth/v1/authorize${QUERY}`],
      ["newline in path", `https://${HOST}/auth/v1/auth\norize${QUERY}`],
      ["carriage return in path", `https://${HOST}/auth/v1/auth\rorize${QUERY}`],
      ["NUL", `${VALID}\u0000`],
      ["DEL (0x7f)", `${VALID}&x=\u007f`],
      ["non-ASCII in query", `${VALID}&x=é`],
      ["fullwidth dot in host", `https://example．supabase.co/auth/v1/authorize${QUERY}`],
      ["line separator U+2028", `${VALID} `],
    ]);
  });

  it("refuses a backslash anywhere", () => {
    expectRefused([
      ["backslash authority and path", `https:\\\\${HOST}\\auth\\v1\\authorize${QUERY}`],
      ["backslash in path", `https://${HOST}/auth\\v1/authorize${QUERY}`],
      ["backslash after host", `https://${HOST}\\auth/v1/authorize${QUERY}`],
      ["backslash in query", `${VALID}&x=a\\b`],
    ]);
  });

  it("refuses a fragment, even an empty one", () => {
    expectRefused([
      ["fragment", `${VALID}#frag`],
      ["empty fragment", `${VALID}#`],
      ["fragment before query", `https://${HOST}/auth/v1/authorize#${QUERY}`],
    ]);
  });

  it("refuses an @ anywhere in the raw authority, including empty userinfo", () => {
    expectRefused([
      ["empty userinfo", `https://@${HOST}/auth/v1/authorize${QUERY}`],
      ["empty user and password", `https://:@${HOST}/auth/v1/authorize${QUERY}`],
      ["username", `https://x@${HOST}/auth/v1/authorize${QUERY}`],
      ["@ with no path", `https://@${HOST}${QUERY}`],
    ]);
  });

  it("refuses a raw path that is not exactly /auth/v1/authorize (dot segments, encoded dots)", () => {
    expectRefused([
      ["/foo/../auth/v1/authorize", `https://${HOST}/foo/../auth/v1/authorize${QUERY}`],
      ["/auth/v1/./authorize", `https://${HOST}/auth/v1/./authorize${QUERY}`],
      ["/auth/v1/x/../authorize", `https://${HOST}/auth/v1/x/../authorize${QUERY}`],
      ["/x/%2e%2e/auth/v1/authorize", `https://${HOST}/x/%2e%2e/auth/v1/authorize${QUERY}`],
      ["/x/%2E%2E/auth/v1/authorize", `https://${HOST}/x/%2E%2E/auth/v1/authorize${QUERY}`],
      ["/x/.%2e/auth/v1/authorize", `https://${HOST}/x/.%2e/auth/v1/authorize${QUERY}`],
      ["/auth/v1/%2e/authorize", `https://${HOST}/auth/v1/%2e/authorize${QUERY}`],
      ["percent-encoded letter", `https://${HOST}/auth/v1/%61uthorize${QUERY}`],
      ["scheme without slashes", `https:${HOST}/auth/v1/authorize${QUERY}`],
      ["three slashes", `https:///${HOST}/auth/v1/authorize${QUERY}`],
    ]);
  });
});
