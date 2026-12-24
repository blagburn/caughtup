#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * Real-browser sign-out check (specs/hub-settings.md Amendment 6, BR4).
 * Builds and starts the app in production mode against a local fake Supabase
 * auth server, puts a recording proxy in front of it so the script sees the
 * exact request the server received, and drives the Playwright Chromium the
 * hub fixture harness uses. Writes a log of steps, status codes and cookie
 * names only. Exits non-zero on any failed assertion.
 *
 *   node scripts/verify-signout-browser.mjs [--log <path>]
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAYWRIGHT_VERSION = "1.65.1";
const DEFAULT_LOG = path.join("verify", "hub-settings", "signout-browser.txt");
const CHUNK_SIZE = 3180;
const READER_EMAIL = "reader@example.test";
const READER_ID = "11111111-1111-4111-8111-111111111111";

function refuseEnvFiles() {
  // Security: a real .env* file must never be loaded into this test's build or server.
  const found = readdirSync(ROOT).filter((name) => name.startsWith(".env") && name !== ".env.example").sort();
  if (found.length === 0) return;
  console.error(`refusing to run: remove these files from the repository root first: ${found.join(", ")}`);
  process.exit(1);
}

function parseArgs(argv) {
  let log = DEFAULT_LOG;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--log") {
      log = argv[++i];
      if (!log) throw new Error("--log needs a path");
    } else {
      throw new Error(`unknown argument ${argv[i]}`);
    }
  }
  return { log: path.resolve(ROOT, log) };
}

const lines = [];
let failures = 0;
function note(line) {
  lines.push(line);
  console.log(line);
}
function check(condition, message) {
  note(`${condition ? "PASS" : "FAIL"} ${message}`);
  if (!condition) failures++;
  return condition;
}

function listen(server, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve(server.address().port));
  });
}
function close(server) {
  return new Promise((resolve) => {
    if (!server?.listening) return resolve();
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}
async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

const b64u = (value) => Buffer.from(value).toString("base64url");

function fakeSupabase() {
  const active = new Set();
  const calls = [];
  const user = () => ({
    id: READER_ID, aud: "authenticated", role: "authenticated", email: READER_EMAIL,
    app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z",
  });
  const accessToken = (sessionId, exp) => [
    b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    b64u(JSON.stringify({ sub: READER_ID, email: READER_EMAIL, exp, iat: exp - 3600, aud: "authenticated", role: "authenticated", session_id: sessionId })),
    b64u("fake-signature"),
  ].join(".");
  const session = (sessionId, pad = 0) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return {
      access_token: accessToken(sessionId, exp), token_type: "bearer", expires_in: 3600, expires_at: exp,
      refresh_token: `refresh-${sessionId}`, user: { ...user(), user_metadata: pad ? { pad: "p".repeat(pad) } : {} },
    };
  };
  const sessionOf = (req) => {
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ")) return null;
    try {
      return JSON.parse(Buffer.from(auth.slice(7).split(".")[1] ?? "", "base64url").toString()).session_id ?? null;
    } catch {
      return null;
    }
  };
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    const url = new URL(req.url, "http://127.0.0.1");
    calls.push({ method: req.method, path: url.pathname });
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (url.pathname === "/auth/v1/user" && req.method === "GET") {
      return active.has(sessionOf(req)) ? send(200, user()) : send(403, { code: "session_not_found", msg: "session not found" });
    }
    if (url.pathname === "/auth/v1/logout" && req.method === "POST") {
      active.delete(sessionOf(req));
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === "/auth/v1/token" && req.method === "POST") {
      const id = randomUUID();
      active.add(id);
      return send(200, session(id));
    }
    if (url.pathname.startsWith("/rest/v1/")) return send(200, [], { "content-range": "*/0" });
    return send(404, { msg: "not found" });
  });
  return {
    server,
    mint(pad) {
      const id = randomUUID();
      active.add(id);
      return session(id, pad);
    },
    logouts: () => calls.filter((call) => call.method === "POST" && call.path === "/auth/v1/logout").length,
    reset: () => { calls.length = 0; },
  };
}

function recordingProxy(targetPort) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const entry = {
      method: req.method, path: new URL(req.url, "http://127.0.0.1").pathname,
      origin: req.headers.origin ?? null, site: req.headers["sec-fetch-site"] ?? null,
      mode: req.headers["sec-fetch-mode"] ?? null, dest: req.headers["sec-fetch-dest"] ?? null,
      cookieNames: (req.headers.cookie ?? "").split(";").map((part) => part.split("=", 1)[0].trim()).filter(Boolean),
      status: null, location: null, setCookieNames: [],
    };
    seen.push(entry);
    const upstream = http.request({ host: "127.0.0.1", port: targetPort, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      entry.status = answer.statusCode;
      entry.location = answer.headers.location ?? null;
      entry.setCookieNames = (answer.headers["set-cookie"] ?? []).map((line) => line.split("=", 1)[0]);
      res.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(res);
    });
    upstream.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  return { server, seen, reset: () => { seen.length = 0; } };
}

function attackerSite() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const target = url.searchParams.get("target") ?? "";
    const meta = url.searchParams.get("policy") === "no-referrer" ? '<meta name="referrer" content="no-referrer">' : "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head>${meta}</head><body><form method="post" action="${target.replace(/"/g, "&quot;")}"><button type="submit">Sign out</button></form></body></html>`);
  });
  return { server };
}

function sessionCookies(storageKey, value) {
  const encoded = `base64-${b64u(JSON.stringify(value))}`;
  if (encoded.length <= CHUNK_SIZE) return [[storageKey, encoded]];
  const out = [];
  for (let i = 0; i * CHUNK_SIZE < encoded.length; i++) out.push([`${storageKey}.${i}`, encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)]);
  return out;
}

function run(command, args, env, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(Object.assign(new Error(`${label} exited ${code}`), { output }))));
  });
}

async function waitForServer(url, child, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("next start exited early");
    try {
      await fetch(url, { redirect: "manual" });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("next start did not answer in time");
}

function loadPlaywright() {
  let bin;
  try {
    bin = execFileSync("npx", ["--no", "-p", `playwright@${PLAYWRIGHT_VERSION}`, "sh", "-c", "command -v playwright"], {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
  const pkgDir = path.dirname(realpathSync(bin));
  return import(pathToFileURL(path.join(pkgDir, "index.mjs")).href);
}

function childEnv(extra) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NEXT_TELEMETRY_DISABLED: "1" };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return { ...env, ...extra };
}

const authNames = (names) => names.filter((name) => name.startsWith("sb-"));
const pathOf = (url) => new URL(url).pathname;

async function signOutFromPage(ctx, startPath) {
  const { page, context, app, proxy, fake, storageKey } = ctx;
  note(`-- sign out from ${startPath}`);
  await context.clearCookies();
  const pairs = [...sessionCookies(storageKey, fake.mint(4000)), ["theme", "paper"]];
  await context.addCookies(pairs.map(([name, value]) => ({ name, value, url: app, httpOnly: name.startsWith("sb-"), secure: true, sameSite: "Lax" })));
  const jarBefore = (await context.cookies(app)).map((cookie) => cookie.name);
  note(`jar before: ${jarBefore.join(", ")}`);
  check(authNames(jarBefore).some((name) => /\.\d+$/.test(name)) && authNames(jarBefore).length >= 2, `${startPath}: signed-in jar holds a chunked sb-* session`);
  proxy.reset();
  fake.reset();

  const opened = await page.goto(`${app}${startPath}`);
  note(`GET ${startPath} -> ${opened?.status()} at ${pathOf(page.url())}`);
  check(opened?.status() === 200 && pathOf(page.url()) === startPath, `${startPath}: page opens signed in`);

  await page.locator("details.hub-account > summary").click();
  check(await page.locator("details.hub-account").evaluate((element) => element.open), `${startPath}: ACCOUNT menu opens`);
  const signOut = page.locator('details.hub-account form[action="/auth/signout"] button[type="submit"]');
  check((await signOut.count()) === 1, `${startPath}: one Sign out button in the menu`);
  proxy.reset();
  await Promise.all([page.waitForURL((url) => url.pathname === "/signin", { timeout: 15000 }).catch(() => {}), signOut.click()]);

  const post = proxy.seen.find((entry) => entry.method === "POST" && entry.path === "/auth/signout");
  check(Boolean(post), `${startPath}: POST /auth/signout reached the server`);
  if (post) {
    note(`POST /auth/signout seen: Origin=${post.origin} Sec-Fetch-Site=${post.site} Sec-Fetch-Mode=${post.mode} Sec-Fetch-Dest=${post.dest} cookies=[${post.cookieNames.join(", ")}]`);
    note(`POST /auth/signout -> ${post.status} Location=${post.location} Set-Cookie names=[${post.setCookieNames.join(", ")}]`);
    check(post.origin === "null", `${startPath}: browser sent Origin: null`);
    check(post.site === "same-origin", `${startPath}: browser sent Sec-Fetch-Site: same-origin`);
    check(post.mode === "navigate", `${startPath}: browser sent Sec-Fetch-Mode: navigate`);
    check(post.status === 303, `${startPath}: sign-out answered 303`);
    check(post.location === `${app}/signin`, `${startPath}: Location is exactly APP_ORIGIN/signin`);
  }
  const jarAfter = (await context.cookies(app)).map((cookie) => cookie.name);
  note(`jar after: ${jarAfter.join(", ") || "(empty)"}`);
  check(authNames(jarAfter).length === 0, `${startPath}: no sb-* cookie left in the browser jar`);
  check(fake.logouts() === 1, `${startPath}: fake Supabase saw exactly one logout (saw ${fake.logouts()})`);

  proxy.reset();
  const home = await page.goto(`${app}/`);
  const first = proxy.seen.find((entry) => entry.method === "GET" && entry.path === "/");
  note(`GET / -> ${first?.status} Location=${first?.location} then ${home?.status()} at ${pathOf(page.url())}`);
  check(pathOf(page.url()) === "/signin", `${startPath}: GET / afterwards lands on /signin`);
}

async function foreignPost(ctx, label, attackerOrigin, policy, expectStatus) {
  const { page, context, app, proxy, fake, storageKey } = ctx;
  note(`-- ${label}`);
  await context.clearCookies();
  const pairs = sessionCookies(storageKey, fake.mint(4000));
  await context.addCookies(pairs.map(([name, value]) => ({ name, value, url: app, httpOnly: true, secure: true, sameSite: "Lax" })));
  fake.reset();
  const query = new URLSearchParams({ target: `${app}/auth/signout`, ...(policy ? { policy } : {}) });
  await page.goto(`${attackerOrigin}/form?${query}`);
  proxy.reset();
  await Promise.all([page.waitForLoadState("load").catch(() => {}), page.locator("button[type=submit]").click()]);
  await page.waitForTimeout(500);
  const post = proxy.seen.find((entry) => entry.method === "POST" && entry.path === "/auth/signout");
  check(Boolean(post), `${label}: POST /auth/signout reached the server`);
  if (post) {
    note(`POST /auth/signout seen: Origin=${post.origin} Sec-Fetch-Site=${post.site} Sec-Fetch-Mode=${post.mode} cookies=[${post.cookieNames.join(", ")}]`);
    note(`POST /auth/signout -> ${post.status} Location=${post.location} Set-Cookie names=[${post.setCookieNames.join(", ") || ""}]`);
    if (expectStatus === 403) {
      check(post.status === 403, `${label}: answered 403`);
    } else {
      check(post.status !== 303, `${label}: not signed out (answered ${post.status})`);
      check(post.cookieNames.length === 0, `${label}: browser sent no cookie (SameSite=Lax)`);
      check(post.status === 307, `${label}: answered exactly 307`);
      check(post.location === `${app}/signin`, `${label}: Location is exactly APP_ORIGIN/signin`);
    }
    check(authNames(post.setCookieNames).length === 0, `${label}: no sb-* Set-Cookie`);
    check(post.setCookieNames.length === 0, `${label}: no Set-Cookie at all`);
  }
  check(fake.logouts() === 0, `${label}: fake Supabase saw no logout`);
  const jar = (await context.cookies(app)).map((cookie) => cookie.name);
  note(`jar after: ${jar.join(", ") || "(empty)"}`);
  check(authNames(jar).length === pairs.length, `${label}: session cookies still in the jar`);
  const expected = pairs.map(([name]) => name).sort().join(",");
  check(authNames(jar).sort().join(",") === expected, `${label}: jar holds exactly the session cookie names set before`);
  const settings = await page.goto(`${app}/settings`);
  note(`GET /settings -> ${settings?.status()} at ${pathOf(page.url())}`);
  check(pathOf(page.url()) === "/settings", `${label}: session still signs in /settings`);
}

async function main() {
  refuseEnvFiles();
  const { log } = parseArgs(process.argv.slice(2));
  const servers = [];
  let next = null;
  let browser = null;
  try {
    const playwright = await loadPlaywright();
    if (!playwright) {
      check(false, `Playwright ${PLAYWRIGHT_VERSION} is not installed; nothing was installed`);
      return;
    }

    const fake = fakeSupabase();
    const supabasePort = await listen(fake.server);
    servers.push(fake.server);
    const nextPort = await freePort();
    const proxy = recordingProxy(nextPort);
    const appPort = await listen(proxy.server);
    servers.push(proxy.server);
    const attacker = attackerSite();
    const attackerPort = await listen(attacker.server);
    servers.push(attacker.server);
    const app = `http://127.0.0.1:${appPort}`;
    const supabaseUrl = `http://127.0.0.1:${supabasePort}`;
    const storageKey = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
    note(`app behind recording proxy on a local port; fake Supabase on 127.0.0.1; second origin on 127.0.0.1 and localhost`);

    note("-- next build (production)");
    await run(path.join(ROOT, "node_modules", ".bin", "next"), ["build"], childEnv({ NODE_ENV: "production" }), "next build");
    note("next build ok");

    const env = childEnv({
      NODE_ENV: "production",
      APP_ORIGIN: app,
      ALLOWED_EMAIL: READER_EMAIL,
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${randomBytes(18).toString("base64url")}`,
    });
    next = spawn(path.join(ROOT, "node_modules", ".bin", "next"), ["start", "-H", "127.0.0.1", "-p", String(nextPort)], {
      cwd: ROOT, env, stdio: "ignore", detached: true,
    });
    await waitForServer(`http://127.0.0.1:${nextPort}/signin`, next);
    note("next start ok");

    browser = await playwright.chromium.launch().catch(() => playwright.chromium.launch({ channel: "chrome" }));
    const context = await browser.newContext();
    const page = await context.newPage();
    const ctx = { page, context, app, proxy, fake, storageKey };

    await signOutFromPage(ctx, "/settings");
    await signOutFromPage(ctx, "/archive");
    await foreignPost(ctx, "second origin (same site) form POST", `http://127.0.0.1:${attackerPort}`, null, 403);
    await foreignPost(ctx, "second origin (same site) form POST under no-referrer", `http://127.0.0.1:${attackerPort}`, "no-referrer", 403);
    await foreignPost(ctx, "cross-site form POST", `http://localhost:${attackerPort}`, null, 307);
  } catch (error) {
    check(false, `run aborted: ${error.message}`);
  } finally {
    await browser?.close().catch(() => {});
    if (next && next.exitCode === null) {
      try { process.kill(-next.pid, "SIGTERM"); } catch { next.kill("SIGTERM"); }
    }
    await Promise.all(servers.map(close));
    note(failures === 0 ? "RESULT pass" : `RESULT fail (${failures} failed)`);
    mkdirSync(path.dirname(log), { recursive: true });
    writeFileSync(log, `${lines.join("\n")}\n`);
    process.exitCode = failures === 0 ? 0 : 1;
  }
}

await main();
