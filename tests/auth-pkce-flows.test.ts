import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { RequestCookies, ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import {
  appendMutableCookies,
  getModifiedCookieValues,
  MutableRequestCookiesAdapter,
} from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callbackGET } from "@/app/auth/callback/route";
import { GET as googleGET } from "@/app/auth/google/route";
import { isSupabaseAuthorizeUrl } from "@/lib/google-signin";
import { createClient } from "@/lib/supabase/server";

type CookieStore = ReturnType<typeof MutableRequestCookiesAdapter.wrap>;
type AuthClient = SupabaseClient["auth"];

const { holder } = vi.hoisted(() => ({
  holder: {
    store: null as unknown,
    authClients: [] as AuthClient[],
    getUserThrows: false,
    signOutThrows: false,
  },
}));

vi.mock("next/headers", () => ({ cookies: vi.fn(async () => holder.store) }));
vi.mock("@supabase/ssr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supabase/ssr")>();
  return {
    ...actual,
    createServerClient: vi.fn((...args: Parameters<typeof actual.createServerClient>) => {
      const client = actual.createServerClient(...args);
      vi.spyOn(client.auth, "signInWithOAuth");
      vi.spyOn(client.auth, "exchangeCodeForSession");
      if (holder.getUserThrows) {
        vi.spyOn(client.auth, "getUser").mockRejectedValue(new Error("Fake getUser failure"));
      }
      if (holder.signOutThrows) {
        vi.spyOn(client.auth, "signOut").mockRejectedValue(new Error("Fake signOut failure"));
      }
      holder.authClients.push(client.auth);
      return client;
    }),
  };
});

const PROJECT_REF = "abcdefghijklmnopqrst";
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const APP_ORIGIN = "https://your-app.example.com";
const ALLOWED_EMAIL = "allowed@example.com";
const STORAGE_KEY = `sb-${PROJECT_REF}-auth-token`;
const FIXED = `${STORAGE_KEY}-code-verifier`;
const INDEX = `${STORAGE_KEY}-flows-code-verifier`;
const FLOW_ID = "AbCd1234_xy-90";
const SLOT = `${STORAGE_KEY}-flow-${FLOW_ID}-code-verifier`;
const VERIFIERS = [FIXED, INDEX, SLOT, `${SLOT}.0`];
const USER = {
  id: "11111111-1111-4111-8111-111111111111",
  aud: "authenticated",
  email: ALLOWED_EMAIL,
  identities: [{ provider: "google", identity_data: { email: ALLOWED_EMAIL, email_verified: true } }],
};

let jar: Map<string, string>;
let tokenBodies: Array<{ auth_code: string; code_verifier: string }>;
let otpRequests: Array<{ redirect: string; challenge: string }>;
let expectedChallenges: Map<string, string>;
let userReads: number;
let mode: "ok" | "token-error" | "token-throw" | "user-error" | "user-throw" | "foreign-user";
let sessionUser: Record<string, unknown>;
let userBody: Record<string, unknown> | null;
let logout: "204" | "500" | "429" | "network";
let logoutCalls: number;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function session() {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const accessToken = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    sub: USER.id,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.${Buffer.from("sig").toString("base64url")}`;
  return { access_token: accessToken, refresh_token: "refresh-placeholder", token_type: "bearer", expires_in: 3600, user: sessionUser };
}

function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

function begin(path: string, extraHeaders: Record<string, string> = {}) {
  const headers = new Headers(extraHeaders);
  if (jar.size) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  holder.store = MutableRequestCookiesAdapter.wrap(new RequestCookies(headers));
  return new NextRequest(`${APP_ORIGIN}${path}`, { headers });
}

function finish(res: NextResponse) {
  const headers = new Headers(res.headers);
  appendMutableCookies(headers, holder.store as CookieStore);
  for (const cookie of new ResponseCookies(headers).getAll()) {
    if (cookie.maxAge === 0 || (cookie.expires && new Date(cookie.expires).getTime() <= Date.now())) {
      jar.delete(cookie.name);
    } else {
      jar.set(cookie.name, cookie.value);
    }
  }
  return headers;
}

function decodeCookie(name: string): unknown {
  const value = jar.get(name)!;
  return JSON.parse(value.startsWith("base64-")
    ? Buffer.from(value.slice(7), "base64url").toString()
    : value);
}

function newFlow(previousNames: Set<string>) {
  const names = [...jar.keys()].filter((name) =>
    name.startsWith(`${STORAGE_KEY}-flow-`) && !previousNames.has(name),
  );
  expect(names).toHaveLength(1);
  const name = names[0]!;
  const flowId = name.slice(`${STORAGE_KEY}-flow-`.length, -"-code-verifier".length);
  expect(flowId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  const verifier = decodeCookie(name);
  expect(typeof verifier).toBe("string");
  expect(decodeCookie(INDEX)).toContain(flowId);
  expect(decodeCookie(FIXED)).toBe(verifier);
  return { name, flowId, verifier: verifier as string };
}

async function startMagic() {
  const previous = new Set(jar.keys());
  begin("/signin");
  const client = await createClient();
  const { error } = await client.auth.signInWithOtp({
    email: ALLOWED_EMAIL,
    options: { emailRedirectTo: `${APP_ORIGIN}/auth/callback`, shouldCreateUser: false },
  });
  expect(error).toBeNull();
  finish(NextResponse.next());
  const flow = newFlow(previous);
  expect(challenge(flow.verifier)).toBe(otpRequests.at(-1)!.challenge);
  return flow;
}

async function startGoogle() {
  const previous = new Set(jar.keys());
  const res = await googleGET(begin("/auth/google"));
  const headers = finish(res);
  expect(res.status).toBe(307);
  const location = new URL(res.headers.get("location")!);
  expect(location.origin).toBe(SUPABASE_URL);
  expect(location.pathname).toBe("/auth/v1/authorize");
  const flow = newFlow(previous);
  expect(challenge(flow.verifier)).toBe(location.searchParams.get("code_challenge"));
  return { ...flow, headers, redirect: location.searchParams.get("redirect_to") };
}

async function expectCompleted(code: string, flow: Awaited<ReturnType<typeof startMagic>>) {
  expectedChallenges.set(code, challenge(flow.verifier));
  const res = await callbackGET(begin(`/auth/callback?code=${code}&sb_flow_id=${flow.flowId}`));
  finish(res);
  expect.soft(tokenBodies).toEqual([{ auth_code: code, code_verifier: flow.verifier }]);
  expect.soft(res.status).toBe(307);
  expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
  expect.soft(userReads).toBe(1);
  expect.soft(jar.has(STORAGE_KEY)).toBe(true);
}

function seedVerifiers() {
  const value = `base64-${Buffer.from(JSON.stringify("verifier-placeholder")).toString("base64url")}`;
  for (const name of VERIFIERS) jar.set(name, value);
  jar.set("theme", "dark");
}

function expectExpired(headers: Headers, names: string[]) {
  const cookies = new ResponseCookies(headers);
  for (const name of names) {
    const cookie = cookies.get(name);
    expect(cookie, name).toBeDefined();
    const raw = headers.getSetCookie().filter((h) => h.startsWith(`${name}=`));
    expect(raw, name).toHaveLength(1);
    expect(raw[0], name).toContain(`${name}=;`);
    expect(cookie!.maxAge === 0 || (cookie!.expires !== undefined && new Date(cookie!.expires).getTime() === 0), name).toBe(true);
    expect(cookie, name).toMatchObject({ path: "/", httpOnly: true, secure: true, sameSite: "lax" });
  }
  expect(cookies.get("theme")).toBeUndefined();
  expect(jar.get("theme")).toBe("dark");
}

describe("per-flow PKCE with real Supabase SSR and auth-js (signin-wording-cleanup C)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    holder.authClients = [];
    jar = new Map();
    tokenBodies = [];
    otpRequests = [];
    expectedChallenges = new Map();
    userReads = 0;
    mode = "ok";
    sessionUser = USER;
    userBody = null;
    logout = "204";
    logoutCalls = 0;
    holder.getUserThrows = false;
    holder.signOutThrows = false;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    vi.stubEnv("ALLOW_GOOGLE_SIGNIN", "true");
    vi.stubEnv("ALLOWED_EMAIL", ALLOWED_EMAIL);
    vi.stubEnv("ALLOWED_X_USER_ID", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_dummy");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== SUPABASE_URL) throw new Error("Unexpected fake fetch origin");
      if (url.pathname === "/auth/v1/otp") {
        const body = JSON.parse(String(init?.body));
        otpRequests.push({ redirect: url.searchParams.get("redirect_to")!, challenge: body.code_challenge });
        return json({});
      }
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
        const body = JSON.parse(String(init?.body));
        tokenBodies.push(body);
        if (mode === "token-throw") throw new Error("Fake token network failure");
        if (mode === "token-error" || expectedChallenges.get(body.auth_code) !== challenge(body.code_verifier)) {
          return json({ error: "invalid_grant", error_description: "Verifier mismatch" }, 400);
        }
        return json(session());
      }
      if (url.pathname === "/auth/v1/user") {
        userReads++;
        if (mode === "user-throw") throw new Error("Fake user network failure");
        if (mode === "user-error") return json({ message: "Invalid user" }, 401);
        if (userBody !== null) return json(userBody);
        return json(mode === "foreign-user" ? { ...USER, email: "other@example.com" } : USER);
      }
      if (url.pathname === "/auth/v1/logout") {
        logoutCalls++;
        if (logout === "network") throw new Error("Fake logout network failure");
        if (logout === "500") return json({ message: "Fake logout failure" }, 500);
        if (logout === "429") return json({ message: "Fake logout rate limit" }, 429);
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fake fetch path ${url.pathname}`);
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    holder.store = null;
  });

  it("F1 enables appendPkceFlowIdToRedirects in the server client and magic-link redirect", async () => {
    const flow = await startMagic();
    const options = vi.mocked(createServerClient).mock.calls.at(-1)?.[2];
    expect.soft(options?.auth?.experimental?.appendPkceFlowIdToRedirects).toBe(true);
    expect.soft(otpRequests[0]!.redirect).toBe(`${APP_ORIGIN}/auth/callback?sb_flow_id=${flow.flowId}`);
  });

  it("F1 includes the SDK flow id in the Google callback redirect", async () => {
    const google = await startGoogle();
    expect(google.redirect).toBe(`${APP_ORIGIN}/auth/callback?sb_flow_id=${google.flowId}`);
  });

  it("F2 completes a magic link with its own verifier after Google starts in the same jar", async () => {
    const magic = await startMagic();
    const google = await startGoogle();
    expect(magic.verifier).not.toBe(google.verifier);
    await expectCompleted("magic-code", magic);
  });

  it("F3 completes Google with its own verifier after a magic link starts in the same jar", async () => {
    const google = await startGoogle();
    const magic = await startMagic();
    expect(google.verifier).not.toBe(magic.verifier);
    await expectCompleted("google-code", google);
  });

  it.each([
    ["repeated", `sb_flow_id=${FLOW_ID}&sb_flow_id=${FLOW_ID}`],
    ["different repeated", `sb_flow_id=${FLOW_ID}&sb_flow_id=OtherFlow99`],
    ["dot path", "sb_flow_id=../x"],
    ["seven chars", "sb_flow_id=1234567"],
    ["65 chars", `sb_flow_id=${"a".repeat(65)}`],
    ["NUL", "sb_flow_id=%00"],
  ])("F4 refuses %s flow id before exchange or token call", async (_label, query) => {
    const magic = await startMagic();
    const names = [...jar.keys()];
    jar.set("theme", "dark");
    expectedChallenges.set("magic-code", challenge(magic.verifier));
    const previousClients = holder.authClients.length;
    const res = await callbackGET(begin(`/auth/callback?code=magic-code&${query}`));
    const headers = finish(res);
    expect.soft(tokenBodies).toEqual([]);
    for (const client of holder.authClients.slice(previousClients)) {
      expect.soft(client.exchangeCodeForSession).not.toHaveBeenCalled();
    }
    expect.soft(res.status).toBe(307);
    expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=failed`);
    expectExpired(headers, names);
  });

  it("F5 exchanges a callback without sb_flow_id using only the fixed key and no options", async () => {
    const magic = await startMagic();
    jar.delete(magic.name);
    expectedChallenges.set("legacy-code", challenge(magic.verifier));
    const res = await callbackGET(begin("/auth/callback?code=legacy-code"));
    finish(res);
    expect(holder.authClients.at(-1)!.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith("legacy-code");
    expect(tokenBodies).toEqual([{ auth_code: "legacy-code", code_verifier: magic.verifier }]);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
  });

  it("F6 leaves a request magic-link slot untouched and shortens only newly written verifiers", async () => {
    const magic = await startMagic();
    const google = await startGoogle();
    const cookies = new ResponseCookies(google.headers);
    expect.soft(cookies.get(magic.name)).toBeUndefined();
    for (const name of [google.name, INDEX, FIXED]) {
      expect.soft(cookies.get(name), name).toMatchObject({ maxAge: 600, httpOnly: true, secure: true, sameSite: "lax", path: "/" });
      expect.soft(cookies.get(name)?.value, name).toBeTruthy();
    }
    expect.soft(decodeCookie(magic.name)).toBe(magic.verifier);
  });

  it.each(["cross-site", "same-site"])("F7 refuses Sec-Fetch-Site %s without Supabase or cookie changes", async (site) => {
    const magic = await startMagic();
    const before = new Map(jar);
    vi.mocked(createServerClient).mockClear();
    const previousClients = holder.authClients.length;
    const res = await googleGET(begin("/auth/google", { "sec-fetch-site": site }));
    const headers = finish(res);
    expect.soft(res.status).toBe(307);
    expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=unavailable`);
    expect.soft(createServerClient).not.toHaveBeenCalled();
    for (const client of holder.authClients.slice(previousClients)) {
      expect.soft(client.signInWithOAuth).not.toHaveBeenCalled();
    }
    expect.soft(headers.getSetCookie()).toEqual([]);
    expect.soft(jar).toEqual(before);
    expect.soft(jar.has(magic.name)).toBe(true);
  });

  it.each(["same-origin", "none", undefined])("F7 allows Sec-Fetch-Site %s to start Google normally", async (site) => {
    const res = await googleGET(begin("/auth/google", site ? { "sec-fetch-site": site } : {}));
    const headers = finish(res);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin).toBe(SUPABASE_URL);
    expect(holder.authClients.at(-1)!.signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(headers.getSetCookie().length).toBeGreaterThan(0);
  });

  it.each([
    ["success", "?code=cleanup-code", "/archive"],
    ["missing code", "", "/signin"],
    ["OAuth error", "?error=access_denied", "/signin?error=failed"],
    ["signup disabled", "?error_code=signup_disabled", "/signin?error=not_allowed"],
    ["blank allowlist", "?code=cleanup-code", "/signin"],
    ["blank origin", "?code=cleanup-code", "/signin"],
    ["client throws", "?code=cleanup-code", "/signin?error=failed"],
    ["token-error", "?code=cleanup-code", "/signin?error=failed"],
    ["token-throw", "?code=cleanup-code", "/signin?error=failed"],
    ["user-error", "?code=cleanup-code", "/signin?error=failed"],
    ["user-throw", "?code=cleanup-code", "/signin?error=failed"],
    ["foreign-user", "?code=cleanup-code", "/signin?error=not_allowed"],
  ])("F9 callback %s still expires every request verifier after Next finalization", async (label, query, landing) => {
    seedVerifiers();
    expectedChallenges.set("cleanup-code", challenge("verifier-placeholder"));
    if (label === "blank allowlist") {
      vi.stubEnv("ALLOWED_EMAIL", "");
      vi.stubEnv("ALLOWED_X_USER_ID", "");
    }
    else if (label === "blank origin") vi.stubEnv("APP_ORIGIN", "");
    else if (label === "client throws") vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    else if (["token-error", "token-throw", "user-error", "user-throw", "foreign-user"].includes(label)) {
      mode = label as typeof mode;
    }
    const res = await callbackGET(begin(`/auth/callback${query}`));
    const headers = finish(res);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(label === "blank origin" ? landing : `${APP_ORIGIN}${landing}`);
    expectExpired(headers, VERIFIERS);
    if (label === "success") expect(new ResponseCookies(headers).get(STORAGE_KEY)?.value).toBeTruthy();
  });

  it.each(["blank allowlist", "blank origin", "blank Supabase URL", "client throws", "OAuth error", "OAuth throws", "refused URL"])(
    "F9 Google failure %s still expires request and written verifiers",
    async (label) => {
      seedVerifiers();
      const request = begin("/auth/google");
      const written = `${STORAGE_KEY}-flow-WrittenFlow99-code-verifier`;
      if (label === "blank allowlist") {
      vi.stubEnv("ALLOWED_EMAIL", "");
      vi.stubEnv("ALLOWED_X_USER_ID", "");
    }
      else if (label === "blank origin") vi.stubEnv("APP_ORIGIN", "");
      else if (label === "blank Supabase URL") vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      else if (label === "client throws") vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
      else {
        const client = await createClient();
        vi.mocked(client.auth.signInWithOAuth).mockImplementation(async () => {
          (holder.store as CookieStore).set(written, "written-placeholder", { maxAge: 34560000 });
          if (label === "OAuth throws") throw new Error("Fake OAuth failure");
          return {
            data: { provider: "google", url: label === "refused URL" ? "https://evil.example/authorize" : null },
            error: label === "OAuth error" ? new Error("Fake OAuth error") : null,
          } as Awaited<ReturnType<AuthClient["signInWithOAuth"]>>;
        });
        vi.mocked(createServerClient).mockReturnValueOnce(client);
      }
      const res = await googleGET(request);
      const headers = finish(res);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(label === "blank origin"
        ? "/signin?error=unavailable" : `${APP_ORIGIN}/signin?error=unavailable`);
      expectExpired(headers, label.startsWith("OAuth") || label === "refused URL" ? [...VERIFIERS, written] : VERIFIERS);
    },
  );

  const SESSION_NAME = new RegExp(`^${STORAGE_KEY}(?:\\.(?:0|[1-9][0-9]*))?$`);
  const CHUNKED_USER = { ...USER, user_metadata: { padding: "p".repeat(6000) } };
  const HUNDRED_CHUNK_USER = { ...USER, user_metadata: { padding: "p".repeat(260000) } };
  const STALE = `base64-${Buffer.from(JSON.stringify("stale-placeholder")).toString("base64url")}`;

  function startCallback(user: Record<string, unknown>) {
    seedVerifiers();
    jar.set(`${STORAGE_KEY}.3`, STALE);
    expectedChallenges.set("session-code", challenge("verifier-placeholder"));
    sessionUser = user;
    const requestNames = [...jar.keys()];
    return { request: begin("/auth/callback?code=session-code"), requestNames };
  }

  const SIGN_OUT_OUTCOMES = ["204", "500", "429", "network", "throws"] as const;
  const REFUSALS = [
    ["not allowlisted", "/signin?error=not_allowed"],
    ["unverified Google", "/signin?error=failed"],
    ["malformed identities", "/signin?error=failed"],
    ["getUser error", "/signin?error=failed"],
    ["getUser throws", "/signin?error=failed"],
  ] as const;

  it.each(
    SIGN_OUT_OUTCOMES.flatMap((signOut) => REFUSALS.flatMap(([reason, landing]) =>
      (["whole", "chunked"] as const).map((session) => [signOut, reason, session, landing] as const))),
  )("SX1 signOut %s on a %s refusal (%s session) expires the session cookie and its chunks after Next finalization", async (signOut, reason, session, landing) => {
    if (signOut === "throws") holder.signOutThrows = true;
    else logout = signOut;
    const user = session === "chunked" ? CHUNKED_USER : USER;
    if (reason === "not allowlisted") mode = "foreign-user";
    else if (reason === "unverified Google") {
      userBody = { ...user, identities: [{ provider: "google", identity_data: { email: ALLOWED_EMAIL, email_verified: false } }] };
    } else if (reason === "malformed identities") userBody = { ...user, identities: [null] };
    else if (reason === "getUser error") mode = "user-error";
    else holder.getUserThrows = true;
    const { request, requestNames } = startCallback(user);

    const res = await callbackGET(request);
    const written = getModifiedCookieValues(holder.store as CookieStore).map(({ name }) => name);
    const headers = finish(res);

    expect.soft(tokenBodies).toHaveLength(1);
    if (signOut === "throws") expect.soft(holder.authClients.at(-1)!.signOut).toHaveBeenCalled();
    else expect.soft(logoutCalls).toBeGreaterThan(0);
    expect.soft(res.status).toBe(307);
    expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}${landing}`);
    expect(written).toEqual(expect.arrayContaining(session === "chunked"
      ? [`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`]
      : [STORAGE_KEY]));
    const sessionNames = [...new Set([STORAGE_KEY, ...requestNames, ...written])].filter((name) => SESSION_NAME.test(name));
    expect(sessionNames).toContain(`${STORAGE_KEY}.3`);
    expectExpired(headers, sessionNames);
    expect([...jar.keys()].filter((name) => SESSION_NAME.test(name))).toEqual([]);
  });

  it.each(
    (["on the request", "written by the exchange"] as const).flatMap((source) =>
      (["500", "429", "throws"] as const).map((signOut) => [source, signOut] as const)),
  )("SX1 a .100 session chunk %s is expired after Next finalization when signOut %s", async (source, signOut) => {
    if (signOut === "throws") holder.signOutThrows = true;
    else logout = signOut;
    const user = source === "written by the exchange" ? HUNDRED_CHUNK_USER : USER;
    userBody = { ...user, identities: [{ provider: "google", identity_data: { email: ALLOWED_EMAIL, email_verified: false } }] };
    const decoys = [`${STORAGE_KEY}.01`, `${STORAGE_KEY}.1a`];
    for (const name of decoys) jar.set(name, STALE);
    if (source === "on the request") {
      jar.set(`${STORAGE_KEY}.100`, STALE);
      jar.set(`${STORAGE_KEY}.1000`, STALE);
    }
    const { request, requestNames } = startCallback(user);

    const res = await callbackGET(request);
    const written = getModifiedCookieValues(holder.store as CookieStore).map(({ name }) => name);
    const headers = finish(res);

    expect.soft(tokenBodies).toHaveLength(1);
    if (signOut === "throws") expect.soft(holder.authClients.at(-1)!.signOut).toHaveBeenCalled();
    else expect.soft(logoutCalls).toBeGreaterThan(0);
    expect.soft(res.status).toBe(307);
    expect.soft(res.headers.get("location")).toBe(`${APP_ORIGIN}/signin?error=failed`);
    const highChunks = [...new Set([...requestNames, ...written])].filter((name) =>
      name.startsWith(`${STORAGE_KEY}.`) && Number(name.slice(STORAGE_KEY.length + 1)) >= 100);
    expect(highChunks).toEqual(expect.arrayContaining(source === "on the request"
      ? [`${STORAGE_KEY}.100`, `${STORAGE_KEY}.1000`]
      : [`${STORAGE_KEY}.100`]));
    if (source === "written by the exchange") {
      expect(written).toContain(`${STORAGE_KEY}.100`);
      expect(requestNames.filter((name) => highChunks.includes(name))).toEqual([]);
    }
    expectExpired(headers, highChunks);
    expect([...jar.keys()].filter((name) => SESSION_NAME.test(name))).toEqual([]);
    const cookies = new ResponseCookies(headers);
    for (const name of decoys) {
      expect.soft(SESSION_NAME.test(name), name).toBe(false);
      expect.soft(cookies.get(name), name).toBeUndefined();
      expect.soft(jar.get(name), name).toBe(STALE);
    }
  });

  it.each(["whole", "chunked"] as const)("SX1 success with a %s session leaves every written session cookie set", async (session) => {
    const { request } = startCallback(session === "chunked" ? CHUNKED_USER : USER);
    const res = await callbackGET(request);
    const written = getModifiedCookieValues(holder.store as CookieStore)
      .filter(({ name, value }) => SESSION_NAME.test(name) && value !== "")
      .map(({ name }) => name);
    const headers = finish(res);
    expect(res.headers.get("location")).toBe(`${APP_ORIGIN}/archive`);
    expect(written).toEqual(session === "chunked"
      ? expect.arrayContaining([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`])
      : [STORAGE_KEY]);
    const cookies = new ResponseCookies(headers);
    for (const name of written) {
      expect.soft(cookies.get(name)?.value, name).toBeTruthy();
      expect.soft(cookies.get(name)?.maxAge, name).toBe(34560000);
      expect.soft(jar.get(name), name).toBeTruthy();
    }
    if (session === "chunked") expect.soft(jar.has(STORAGE_KEY)).toBe(false);
  });
});

function authorizeUrl(redirect: string) {
  const url = new URL(`${SUPABASE_URL}/auth/v1/authorize`);
  url.searchParams.set("provider", "google");
  url.searchParams.set("redirect_to", redirect);
  url.searchParams.set("code_challenge", "challenge-placeholder");
  url.searchParams.set("code_challenge_method", "s256");
  return url.toString();
}

describe("per-flow authorize URL validation", () => {
  it.each(["12345678", FLOW_ID, "A".repeat(64)])("F8 accepts the exact callback with valid flow id %s", (flowId) => {
    expect(isSupabaseAuthorizeUrl(authorizeUrl(`${APP_ORIGIN}/auth/callback?sb_flow_id=${flowId}`), SUPABASE_URL, APP_ORIGIN)).toBe(true);
  });

  it.each([
    ["bare callback", `${APP_ORIGIN}/auth/callback`],
    ["extra parameter", `${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}&next=/archive`],
    ["repeated id", `${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}&sb_flow_id=${FLOW_ID}`],
    ["invalid id", `${APP_ORIGIN}/auth/callback?sb_flow_id=../x`],
    ["seven chars", `${APP_ORIGIN}/auth/callback?sb_flow_id=1234567`],
    ["65 chars", `${APP_ORIGIN}/auth/callback?sb_flow_id=${"a".repeat(65)}`],
    ["NUL", `${APP_ORIGIN}/auth/callback?sb_flow_id=%00`],
    ["different path", `${APP_ORIGIN}/other?sb_flow_id=${FLOW_ID}`],
    ["different origin", `https://evil.example/auth/callback?sb_flow_id=${FLOW_ID}`],
    ["callback fragment", `${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}#frag`],
    ["empty callback fragment", `${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}#`],
  ])("F8 refuses %s", (_label, redirect) => {
    expect(isSupabaseAuthorizeUrl(authorizeUrl(redirect), SUPABASE_URL, APP_ORIGIN)).toBe(false);
  });

  it("F8 refuses an authorize URL fragment", () => {
    expect(isSupabaseAuthorizeUrl(`${authorizeUrl(`${APP_ORIGIN}/auth/callback?sb_flow_id=${FLOW_ID}`)}#frag`, SUPABASE_URL, APP_ORIGIN)).toBe(false);
  });
});

describe("sign-in cleanup wording", () => {
  it.each([
    "specs/taste-taps.md",
    "src/app/api/votes/route.ts",
    "src/lib/auth/require-matt-api.ts",
  ])("W1 removes the inaccurate no-read-or-write wording from %s", (path) => {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\s*\*\s*/g, " ").replace(/\s+/g, " ");
    expect(text).not.toMatch(/Nothing is read or written by the caller|Nothing is read or written before this passes/i);
  });

  it("W1 votes route header names rate limit then Origin then identity", () => {
    const source = readFileSync(new URL("../src/app/api/votes/route.ts", import.meta.url), "utf8");
    const header = source.match(/\/\*[\s\S]*?\*\//)?.[0] ?? "";
    expect(header).toMatch(/rate limit[\s\S]*?->[\s\S]*?Origin[\s\S]*?->[\s\S]*?(?:identity|getUser\(\))/i);
  });

  it("W1 taste-taps step 2 includes Origin between the handler rate limit and identity", () => {
    const source = readFileSync(new URL("../specs/taste-taps.md", import.meta.url), "utf8");
    const contract = source.slice(source.indexOf("### POST /api/votes contract"));
    const step = contract.match(/\n2\. ([\s\S]*?)(?=\n3\.)/)?.[1] ?? "";
    expect(step).toMatch(/rate limit[\s\S]*?Origin[\s\S]*?(?:identity|getUser\(\))/i);
  });
});
