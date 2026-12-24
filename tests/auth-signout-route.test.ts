import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import { appendMutableCookies, MutableRequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { API_CSP } from "@/lib/csp";
import { SECURITY_HEADERS } from "@/lib/security-headers";
import { TEST_APP_ORIGIN } from "./publish-fixtures";

type CookieStore = ReturnType<typeof MutableRequestCookiesAdapter.wrap>;
const { createClientMock, cookiesMock, holder } = vi.hoisted(() => {
  const state: { store: unknown } = { store: null };
  return { createClientMock: vi.fn(), cookiesMock: vi.fn(async () => state.store), holder: state };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/headers", () => ({ cookies: cookiesMock }));
const store = () => holder.store as CookieStore;

const EMAIL = "owner@example.com";
function setup(user: { id: string; email: string } | null = { id: "reader-id", email: EMAIL }, error: unknown = null) {
  const getUser = vi.fn(async () => ({ data: { user }, error }));
  const signOut = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn();
  createClientMock.mockResolvedValue({ auth: { getUser, signOut }, from });
  return { getUser, signOut, from };
}
function request(origin: string | null = TEST_APP_ORIGIN, suffix = "", headers: Record<string, string> = {}, body?: string) {
  holder.store = MutableRequestCookiesAdapter.wrap(new RequestCookies(new Headers(headers.Cookie ? { cookie: headers.Cookie } : {})));
  return new Request(`${TEST_APP_ORIGIN}/auth/signout${suffix}`, {
    method: "POST", headers: { ...(origin === null ? {} : { Origin: origin }), ...headers }, body,
  });
}
const AUTH_COOKIES = "sb-ref-auth-token.0=part-zero; theme=paper; sb-ref-auth-token.1=part-one; sb-ref-auth-token-code-verifier=verifier";
const AUTH_NAMES = ["sb-ref-auth-token.0", "sb-ref-auth-token.1", "sb-ref-auth-token-code-verifier"];
/** The Set-Cookie headers after Next's finalizeResponse merges the request cookie store into the response. */
function finalSetCookies(res: Response): string[] {
  const headers = new Headers(res.headers);
  if (holder.store) appendMutableCookies(headers, store());
  return headers.getSetCookie();
}
const EPOCH = "expires=thu, 01 jan 1970 00:00:00 gmt";
function setCookies(res: Response): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const line of finalSetCookies(res)) {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    byName.set(pair!.split("=", 1)[0]!, attributes.map((attribute) => attribute.toLowerCase()));
  }
  return byName;
}
function expectAuthCookiesExpired(res: Response, names: readonly string[] = AUTH_NAMES) {
  const lines = finalSetCookies(res);
  const set = setCookies(res);
  expect(lines).toHaveLength(set.size);
  expect([...set.keys()].sort()).toEqual([...names].sort());
  for (const line of lines) expect(line).toMatch(/^sb-[^=]+=;/);
  for (const name of names) {
    const attributes = set.get(name)!;
    expect(attributes, name).toContain("max-age=0");
    expect(attributes, name).toContain(EPOCH);
    expect(attributes, name).toContain("path=/");
    expect(attributes, name).toContain("httponly");
    expect(attributes, name).toContain("samesite=lax");
    expect(attributes, name).toContain("secure");
  }
}
function nextRequestCookies(cookieHeader: string, res: Response): string {
  const jar = new Map(cookieHeader.split(";").map((part) => {
    const [name, ...value] = part.trim().split("=");
    return [name!, value.join("=")] as const;
  }));
  for (const line of finalSetCookies(res)) {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    const name = pair!.split("=", 1)[0]!;
    if (attributes.some((attribute) => /^max-age=0$/i.test(attribute))) jar.delete(name);
    else jar.set(name, pair!.slice(name.length + 1));
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}
function expectStoreTakenBeforeClient() {
  expect(cookiesMock).toHaveBeenCalled();
  expect(createClientMock).toHaveBeenCalled();
  expect(cookiesMock.mock.invocationCallOrder[0]).toBeLessThan(createClientMock.mock.invocationCallOrder[0]!);
}
function expectRedirect(res: Response) {
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${TEST_APP_ORIGIN}/signin`);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-security-policy")).toBe(API_CSP);
  for (const { key, value } of SECURITY_HEADERS) expect(res.headers.get(key)).toBe(value);
}

const NAVIGATION = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "navigate" } as const;
const CHUNKED_NAMES = ["sb-ref-auth-token.0", "sb-ref-auth-token.1", "sb-ref-auth-token.2", "sb-ref-auth-token.10", "sb-ref-auth-token.99", "sb-ref-auth-token.100", "sb-ref-auth-token-code-verifier"];
const CHUNKED_COOKIES = [...CHUNKED_NAMES.map((name, i) => `${name}=chunk-${i}`), "theme=paper"].join("; ");
const DECOY_NAMES = ["mysb-ref-auth-token", "not_sb-x", "xsb-1", "theme", "sb", "sb-", "sb-ref/evil"];
const DECOY_COOKIES = DECOY_NAMES.map((name, i) => `${name}=decoy-${i}`).join("; ");
/** A request whose header values reach the route unnormalized, as a non-fetch runtime could deliver them. */
function rawHeaderRequest(raw: Readonly<Record<string, string>>): Request {
  const req = request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES });
  const values = new Map(Object.entries(raw).map(([name, value]) => [name.toLowerCase(), value]));
  class RawHeaders extends Headers {
    override get(name: string): string | null {
      const value = values.get(name.toLowerCase());
      return value === undefined ? super.get(name) : value;
    }
  }
  Object.defineProperty(req, "headers", { value: new RawHeaders(req.headers) });
  return req;
}
/** POST with a cookie store whose set (and optionally getAll) throws once getUser has run; the client may first write one chunk. */
async function signOutWithFailingStore(POST: (request: Request) => Promise<Response>, cookie: string, sdkChunk: string | null, getAllThrows: boolean) {
  const sdkWrite = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 34560000 };
  let broken = false;
  const failure = () => new Error(`private-failure ${EMAIL} reader-id`);
  const failingStore = {
    getAll: (...args: Parameters<CookieStore["getAll"]>) => {
      if (broken && getAllThrows) throw failure();
      return store().getAll(...args);
    },
    set: (...args: Parameters<CookieStore["set"]>) => {
      if (broken) throw failure();
      return store().set(...args);
    },
  };
  cookiesMock.mockImplementation(async () => failingStore);
  const fake = setup();
  fake.getUser.mockImplementation(async () => {
    if (sdkChunk) failingStore.set(sdkChunk, "refreshed", sdkWrite);
    broken = true;
    return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
  });
  const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: cookie }));
  expectRedirect(res);
  expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
  const names = res.headers.getSetCookie().map((line) => line.split("=", 1)[0]!);
  expect(new Set(names).size).toBe(names.length);
  return { res, names };
}

beforeEach(() => {
  vi.clearAllMocks();
  holder.store = null;
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
  vi.stubEnv("ALLOWED_EMAIL", EMAIL);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("POST /auth/signout", () => {
  it("SO1 signs out locally after server identity and returns a secure fixed redirect", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    for (const email of [EMAIL, "other@example.com"]) {
      cookiesMock.mockClear();
      createClientMock.mockClear();
      const fake = setup({ id: "reader-id", email });
      expectRedirect(await POST(request()));
      expectStoreTakenBeforeClient();
      expect(fake.getUser).toHaveBeenCalledTimes(1);
      expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
      expect(fake.getUser.mock.invocationCallOrder[0]).toBeLessThan(fake.signOut.mock.invocationCallOrder[0]!);
      expect(fake.from).not.toHaveBeenCalled();
    }
  });
  it("SO2 rejects a missing Origin, Origin null with no Sec-Fetch-* headers, and non-exact Origins before creating a client", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    for (const origin of [null, "null", "https://evil.example", `${TEST_APP_ORIGIN}/`, `${TEST_APP_ORIGIN}:444`, TEST_APP_ORIGIN.replace("https:", "http:"), "https://CAUGHTUP.vercel.app"]) {
      createClientMock.mockClear();
      const fake = setup();
      const req = request(origin, "", { Cookie: AUTH_COOKIES });
      expect([...req.headers.keys()].filter((name) => name.startsWith("sec-fetch-")), String(origin)).toEqual([]);
      const res = await POST(req);
      expect(res.status, String(origin)).toBe(403);
      expect(finalSetCookies(res), String(origin)).toEqual([]);
      expect(cookiesMock).not.toHaveBeenCalled();
      expect(createClientMock).not.toHaveBeenCalled();
      expect(fake.signOut).not.toHaveBeenCalled();
    }
  });
  it("SO3 fails closed for blank allowlist or invalid application origin", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    for (const [key, value] of [["ALLOWED_EMAIL", "   "], ["APP_ORIGIN", "not an origin"]]) {
      vi.stubEnv("APP_ORIGIN", TEST_APP_ORIGIN);
      vi.stubEnv("ALLOWED_EMAIL", EMAIL);
      vi.stubEnv(key!, value!);
      createClientMock.mockClear();
      setup();
      const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
      expect(res.status).toBe(403);
      expect(finalSetCookies(res)).toEqual([]);
      expect(cookiesMock).not.toHaveBeenCalled();
      expect(createClientMock).not.toHaveBeenCalled();
    }
  });
  it("SO4 skips signOut when getUser has no user or returns an error, and still expires the sb-* cookies", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    for (const [user, error] of [[null, null], [null, new Error("no session")], [{ id: "reader-id", email: EMAIL }, new Error("identity failed")]] as const) {
      const fake = setup(user, error);
      const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
      expectRedirect(res);
      expectAuthCookiesExpired(res);
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.signOut).not.toHaveBeenCalled();
    }
  });
  it("SO5 redirects when signOut throws and logs no request or error data", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const logs = ["error", "warn", "log", "info", "debug"].map((method) => vi.spyOn(console, method as "error").mockImplementation(() => {}));
    const fake = setup();
    fake.signOut.mockRejectedValue(new Error(`private-failure ${EMAIL} reader-id`));
    const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
    expectRedirect(res);
    expectAuthCookiesExpired(res);
    expect(fake.signOut).toHaveBeenCalledOnce();
    createClientMock.mockRejectedValueOnce(new Error(`private-failure ${EMAIL}`));
    const rejected = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
    expectRedirect(rejected);
    expectAuthCookiesExpired(rejected);
    for (const spy of logs) for (const args of spy.mock.calls) {
      expect(args).toHaveLength(1);
      expect(args[0]).toMatch(/^[a-z_]+$/);
      expect(String(args[0])).not.toMatch(/private-failure|reader-id|@/);
    }
  });
  it("SO6 rejects every other method without creating a Supabase client", async () => {
    const route = await import("@/app/auth/signout/route");
    const fake = setup();
    for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"] as const) {
      const res = await route[method](new Request(`${TEST_APP_ORIGIN}/auth/signout`, { method, headers: { Origin: TEST_APP_ORIGIN } }));
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow"), method).toBe("POST");
    }
    expect(createClientMock).not.toHaveBeenCalled();
    expect(fake.signOut).not.toHaveBeenCalled();
  });
  it("SO7 ignores redirect fields and proxy headers", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    setup();
    expectRedirect(await POST(request(TEST_APP_ORIGIN, "?next=https://evil.example&redirect=//evil.example&returnTo=https://evil.example", {
      "Content-Type": "application/x-www-form-urlencoded", Referer: "https://evil.example", Host: "evil.example", "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http",
    }, "next=//evil.example&redirect=https://evil.example&returnTo=//evil.example")));
  });
  it("SO8 a getUser error still leaves the next request with none of the sb-* cookies", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    for (const [user, error] of [[null, new Error("refresh token not found")], [{ id: "reader-id", email: EMAIL }, new Error("identity failed")]] as const) {
      const fake = setup(user, error);
      const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
      expectRedirect(res);
      expect(fake.signOut).not.toHaveBeenCalled();
      const after = nextRequestCookies(AUTH_COOKIES, res);
      expect(after).toBe("theme=paper");
      expect(after).not.toMatch(/(^|; )sb-/);
    }
  });
  it("SO9 after a signOut that wrote its own removals, the final Set-Cookie of every sb-* name has Max-Age=0 and Expires at the epoch", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const sdkRemove = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 0 };
    const sdkWrite = { ...sdkRemove, maxAge: 34560000 };
    for (const cookie of [AUTH_COOKIES, "sb-ref-auth-token=whole; theme=paper"]) {
      cookiesMock.mockClear();
      createClientMock.mockClear();
      const fake = setup();
      const res0 = request(TEST_APP_ORIGIN, "", { Cookie: cookie });
      const sent = cookie.split("; ").map((part) => part.split("=", 1)[0]!).filter((name) => name.startsWith("sb-"));
      fake.getUser.mockImplementation(async () => {
        store().set("sb-ref-auth-token.2", "refreshed", sdkWrite);
        return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
      });
      fake.signOut.mockImplementation(async () => {
        for (const name of [...sent, "sb-ref-auth-token.2"]) store().set(name, "", sdkRemove);
        return { error: null };
      });
      const res = await POST(res0);
      expectRedirect(res);
      expectStoreTakenBeforeClient();
      expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
      expectAuthCookiesExpired(res, [...sent, "sb-ref-auth-token.2"]);
      expect(nextRequestCookies(cookie, res)).toBe("theme=paper");
    }
  });
  it("SO9 when the cookie store is unavailable the response itself expires each sb-* cookie with Max-Age=0 and Expires at the epoch", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const sdkWrite = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 34560000 };
    let storeGone = false;
    cookiesMock.mockImplementation(async () => {
      if (storeGone) throw new Error("outside request scope");
      return holder.store;
    });
    try {
      for (const goneFromStart of [true, false]) {
        errors.mockClear();
        cookiesMock.mockClear();
        createClientMock.mockClear();
        const fake = setup();
        createClientMock.mockImplementation(async () => {
          const sdkStore = (await cookiesMock()) as CookieStore;
          fake.getUser.mockImplementation(async () => {
            sdkStore.set("sb-ref-auth-token.2", "refreshed", sdkWrite);
            storeGone = true;
            return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
          });
          return { auth: { getUser: fake.getUser, signOut: fake.signOut }, from: fake.from };
        });
        const req = request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES });
        storeGone = goneFromStart;
        const res = await POST(req);
        expectRedirect(res);
        expectStoreTakenBeforeClient();
        expect(holder.store).not.toBeNull();
        if (goneFromStart) {
          expect(fake.getUser).not.toHaveBeenCalled();
          expect(errors.mock.calls).toEqual([["auth_signout_error"], ["auth_signout_cookie_store_error"]]);
          expectAuthCookiesExpired(res);
        } else {
          expect(fake.getUser).toHaveBeenCalledOnce();
          expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
          expectAuthCookiesExpired(res, [...AUTH_NAMES, "sb-ref-auth-token.2"]);
        }
        expect(finalSetCookies(res).join("\n")).not.toMatch(/sb-[^=]+=[^;]/);
        expect(nextRequestCookies(AUTH_COOKIES, res)).toBe("theme=paper");
        if (!goneFromStart) expect(errors).not.toHaveBeenCalled();
      }
    } finally {
      cookiesMock.mockImplementation(async () => holder.store);
    }
  });
  it("SO9 when the cookie store fails on set after the client wrote a chunk, the response expires that chunk and every request sb-* cookie", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const logs = ["error", "warn", "log", "info", "debug"].map((method) => vi.spyOn(console, method as "error").mockImplementation(() => {}));
    const sdkWrite = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 34560000 };
    try {
      for (const getAllThrows of [false, true]) {
        for (const spy of logs) spy.mockClear();
        let broken = false;
        const failure = () => new Error(`private-failure ${EMAIL} reader-id`);
        const failingStore = {
          getAll: (...args: Parameters<CookieStore["getAll"]>) => {
            if (broken && getAllThrows) throw failure();
            return store().getAll(...args);
          },
          set: (...args: Parameters<CookieStore["set"]>) => {
            if (broken) throw failure();
            return store().set(...args);
          },
        };
        cookiesMock.mockImplementation(async () => failingStore);
        const fake = setup();
        fake.getUser.mockImplementation(async () => {
          if (!getAllThrows) failingStore.set("sb-ref-auth-token.5", "refreshed", sdkWrite);
          broken = true;
          return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
        });
        const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: AUTH_COOKIES }));
        expectRedirect(res);
        expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
        const names = getAllThrows ? AUTH_NAMES : [...AUTH_NAMES, "sb-ref-auth-token.5"];
        const raw = res.headers.getSetCookie();
        expect(raw).toHaveLength(names.length);
        for (const name of names) {
          const line = raw.find((entry) => entry.startsWith(`${name}=;`))?.toLowerCase();
          expect(line, name).toContain("max-age=0");
          expect(line, name).toContain(EPOCH);
        }
        const merged = setCookies(res);
        expect([...merged.keys()].sort()).toEqual([...names].sort());
        for (const name of names) expect(merged.get(name), name).toContain(EPOCH);
        expect(finalSetCookies(res).join("\n")).not.toMatch(/sb-[^=]+=[^;]/);
        expect(logs.flatMap((spy) => spy.mock.calls)).toEqual([["auth_signout_cookie_store_error"]]);
      }
    } finally {
      cookiesMock.mockImplementation(async () => holder.store);
    }
  });
  it("SO10 accepts Origin null with exactly Sec-Fetch-Site same-origin and Sec-Fetch-Mode navigate, signs out and expires every sb-* cookie", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const extras: Array<Record<string, string>> = [{}, { "Sec-Fetch-Dest": "document", "Sec-Fetch-User": "?1", "Content-Type": "application/x-www-form-urlencoded" }];
    for (const extra of extras) {
      cookiesMock.mockClear();
      createClientMock.mockClear();
      const fake = setup();
      const res = await POST(request("null", "", { ...NAVIGATION, ...extra, Cookie: AUTH_COOKIES }));
      expectRedirect(res);
      expectStoreTakenBeforeClient();
      expect(fake.getUser).toHaveBeenCalledOnce();
      expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
      expectAuthCookiesExpired(res);
      expect(nextRequestCookies(AUTH_COOKIES, res)).toBe("theme=paper");
    }
    const sdkRemove = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 0 };
    const fake = setup();
    const req = request("null", "", { ...NAVIGATION, Cookie: AUTH_COOKIES });
    fake.getUser.mockImplementation(async () => {
      store().set("sb-ref-auth-token.2", "refreshed", { ...sdkRemove, maxAge: 34560000 });
      return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
    });
    fake.signOut.mockImplementation(async () => {
      for (const name of [...AUTH_NAMES, "sb-ref-auth-token.2"]) store().set(name, "", sdkRemove);
      return { error: null };
    });
    const res = await POST(req);
    expectRedirect(res);
    expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expectAuthCookiesExpired(res, [...AUTH_NAMES, "sb-ref-auth-token.2"]);
    expect(nextRequestCookies(AUTH_COOKIES, res)).toBe("theme=paper");
  });
  it("SO11 refuses Origin null without the exact Fetch Metadata pair, and a wrong Origin with the pair, before cookies() or any Supabase call", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const site = (value: string) => ({ "Sec-Fetch-Site": value, "Sec-Fetch-Mode": "navigate" });
    const mode = (value: string) => ({ "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": value });
    const cases: Array<[string, string, Record<string, string>]> = [
      ["no Sec-Fetch-*", "null", {}],
      ["Site only", "null", { "Sec-Fetch-Site": "same-origin" }],
      ["Mode only", "null", { "Sec-Fetch-Mode": "navigate" }],
      ...["cross-site", "same-site", "none", "Same-Origin", "same-origin, same-origin", ""].map((value) => [`Site ${JSON.stringify(value)}`, "null", site(value)] as [string, string, Record<string, string>]),
      ...["cors", "no-cors", "same-origin", "websocket", "Navigate", "", "navigate, navigate"].map((value) => [`Mode ${JSON.stringify(value)}`, "null", mode(value)] as [string, string, Record<string, string>]),
      ...["https://evil.example", "Null", "NULL"].map((origin) => [`Origin ${JSON.stringify(origin)}`, origin, NAVIGATION] as [string, string, Record<string, string>]),
    ];
    const requests: Array<[string, () => Request]> = cases.map(([label, origin, headers]) => [label, () => request(origin, "", { ...headers, Cookie: AUTH_COOKIES })]);
    requests.push(["header joined from two Site and two Mode values", () => {
      const req = request("null", "", { Cookie: AUTH_COOKIES });
      const headers = new Headers(req.headers);
      for (const [name, value] of Object.entries(NAVIGATION)) { headers.append(name, value); headers.append(name, value); }
      return new Request(req, { headers });
    }]);
    for (const [label, raw] of [["Origin \" null\"", { origin: " null", ...NAVIGATION }], ["Site \" same-origin\"", { origin: "null", ...site(" same-origin") }], ["Mode \"navigate \"", { origin: "null", ...mode("navigate ") }]] as const) {
      requests.push([`raw ${label}`, () => rawHeaderRequest(raw)]);
    }
    for (const [label, build] of requests) {
      cookiesMock.mockClear();
      createClientMock.mockClear();
      const fake = setup();
      const res = await POST(build());
      expect(res.status, label).toBe(403);
      expect(res.headers.getSetCookie(), label).toEqual([]);
      expect(finalSetCookies(res), label).toEqual([]);
      expect(cookiesMock, label).not.toHaveBeenCalled();
      expect(createClientMock, label).not.toHaveBeenCalled();
      expect(fake.getUser, label).not.toHaveBeenCalled();
      expect(fake.signOut, label).not.toHaveBeenCalled();
      expect(fake.from, label).not.toHaveBeenCalled();
    }
  });
  it("SO12 a session with .2, .10, .99 and .100 chunks is fully expired on the SO4 and SO9 paths", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const logs = ["error", "warn", "log", "info", "debug"].map((method) => vi.spyOn(console, method as "error").mockImplementation(() => {}));
    const sdkWrite = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: true, maxAge: 34560000 };
    const sdkRemove = { ...sdkWrite, maxAge: 0 };
    const grown = [...CHUNKED_NAMES, "sb-ref-auth-token.101"];
    for (const [user, error] of [[null, null], [null, new Error("no session")], [{ id: "reader-id", email: EMAIL }, new Error("identity failed")]] as const) {
      const fake = setup(user, error);
      const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: CHUNKED_COOKIES }));
      expectRedirect(res);
      expect(fake.signOut).not.toHaveBeenCalled();
      expectAuthCookiesExpired(res, CHUNKED_NAMES);
      expect(nextRequestCookies(CHUNKED_COOKIES, res)).toBe("theme=paper");
    }
    {
      const fake = setup();
      const req = request(TEST_APP_ORIGIN, "", { Cookie: CHUNKED_COOKIES });
      fake.getUser.mockImplementation(async () => {
        store().set("sb-ref-auth-token.100", "refreshed", sdkWrite);
        store().set("sb-ref-auth-token.101", "refreshed", sdkWrite);
        return { data: { user: { id: "reader-id", email: EMAIL } }, error: null };
      });
      fake.signOut.mockImplementation(async () => {
        for (const name of CHUNKED_NAMES.slice(0, 3)) store().set(name, "", sdkRemove);
        return { error: null };
      });
      const res = await POST(req);
      expectRedirect(res);
      expect(fake.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
      expectAuthCookiesExpired(res, grown);
      expect(nextRequestCookies(CHUNKED_COOKIES, res)).toBe("theme=paper");
    }
    try {
      for (const getAllThrows of [false, true]) {
        const { res, names } = await signOutWithFailingStore(POST, CHUNKED_COOKIES, getAllThrows ? null : "sb-ref-auth-token.101", getAllThrows);
        expect(names.sort()).toEqual((getAllThrows ? [...CHUNKED_NAMES] : [...grown]).sort());
        for (const name of names) {
          const line = res.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=;`))?.toLowerCase();
          expect(line, name).toContain("max-age=0");
          expect(line, name).toContain(EPOCH);
        }
        const merged = setCookies(res);
        expect([...merged.keys()].sort()).toEqual([...names].sort());
        for (const name of names) expect(merged.get(name), name).toContain(EPOCH);
        expect(finalSetCookies(res).join("\n")).not.toMatch(/sb-[^=]+=[^;]/);
      }
    } finally {
      cookiesMock.mockImplementation(async () => holder.store);
    }
    for (const spy of logs) for (const args of spy.mock.calls) expect(args).toEqual(["auth_signout_cookie_store_error"]);
  });
  it("SO13 names that only contain or end like an auth cookie name are never expired or listed, on the store path and the response fallback", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cookie = `${AUTH_COOKIES.replace("theme=paper; ", "")}; ${DECOY_COOKIES}`;
    const expectDecoysUntouched = (res: Response, label: string) => {
      const listed = finalSetCookies(res).map((line) => line.split("=", 1)[0]!);
      for (const name of DECOY_NAMES) expect(listed, `${label} ${name}`).not.toContain(name);
      for (const name of DECOY_NAMES) expect(res.headers.getSetCookie().map((line) => line.split("=", 1)[0]!), `${label} ${name}`).not.toContain(name);
      const after = nextRequestCookies(cookie, res).split("; ");
      for (const pair of DECOY_COOKIES.split("; ")) expect(after, label).toContain(pair);
    };
    for (const [label, user, error] of [["signed in", { id: "reader-id", email: EMAIL }, null], ["no user", null, null], ["getUser error", null, new Error("no session")]] as const) {
      const fake = setup(user, error);
      const res = await POST(request(TEST_APP_ORIGIN, "", { Cookie: cookie }));
      expectRedirect(res);
      expect(fake.signOut).toHaveBeenCalledTimes(user ? 1 : 0);
      expectAuthCookiesExpired(res);
      expectDecoysUntouched(res, label);
    }
    try {
      for (const getAllThrows of [false, true]) {
        const { res, names } = await signOutWithFailingStore(POST, cookie, null, getAllThrows);
        expect(names.sort(), String(getAllThrows)).toEqual([...AUTH_NAMES].sort());
        expectDecoysUntouched(res, `fallback getAllThrows=${getAllThrows}`);
      }
    } finally {
      cookiesMock.mockImplementation(async () => holder.store);
    }
  });
});
