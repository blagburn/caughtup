#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { renderToString } from "react-dom/server";
import { build } from "rolldown";

/*
 * Fixture harness for the hub pages (specs/hub-settings.md BR1-BR3).
 * Renders the edition (folio strip, pager), the open account menu, the
 * archive and settings from fixture data only, serves them from a local
 * server with a fake DELETE /api/votes, checks the click wiring and the
 * 390px layout, and saves full-page PNGs to verify/hub-settings/.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "node_modules", ".cache", "render-hub-fixture");
const OUT = path.join(ROOT, "verify", "hub-settings");
const PLAYWRIGHT_VERSION = "1.65.1";
const WIDTHS = [1440, 390];
const PHONE_WIDTH = 390;
const MIN_TARGET_PX = 44;
const STAT_WIDTHS = [1440, 768, 760, 697, 667, 641, 640, 390];
const PAGES = ["edition", "archive", "settings"];

const FONTS_HREF =
  "https://fonts.googleapis.com/css2" +
  "?family=Libre+Caslon+Text:ital,wght@0,400;0,700;1,400" +
  "&family=Libre+Franklin:wght@400;700" +
  "&family=Playfair+Display:wght@900&display=swap";

const NEXT_LINK_STUB = `
import { createElement } from "react";
export default function Link({ href, prefetch, ...rest }) {
  void prefetch;
  return createElement("a", { href, ...rest });
}
`;

const NEXT_NAVIGATION_STUB = `
export function useRouter() {
  return {
    refresh() {
      if (typeof window !== "undefined") window.__HUB_REFRESHES__ = (window.__HUB_REFRESHES__ || 0) + 1;
    },
  };
}
export function redirect() { throw new Error("redirect is not available in the fixture"); }
export function notFound() { throw new Error("notFound is not available in the fixture"); }
`;

const nextStubs = {
  name: "hub-fixture-next-stubs",
  resolveId(id) {
    if (id === "next/link") return "\0hub-next-link";
    if (id === "next/navigation") return "\0hub-next-navigation";
    return null;
  },
  load(id) {
    if (id === "\0hub-next-link") return NEXT_LINK_STUB;
    if (id === "\0hub-next-navigation") return NEXT_NAVIGATION_STUB;
    return null;
  },
};

async function bundleEntries() {
  const entry = path.join(ROOT, "scripts", "render-hub-fixture.entry.tsx");
  const nodeFile = path.join(CACHE, "entry.node.mjs");
  const browserFile = path.join(CACHE, "client.js");

  await build({
    input: entry,
    platform: "node",
    external: [/^react(-dom)?(\/.*)?$/],
    plugins: [nextStubs],
    resolve: { alias: { "@": path.join(ROOT, "src") } },
    transform: { jsx: { runtime: "automatic" } },
    write: true,
    output: { file: nodeFile, format: "esm" },
    logLevel: "warn",
  });

  await build({
    input: entry,
    platform: "browser",
    plugins: [nextStubs],
    resolve: { alias: { "@": path.join(ROOT, "src") } },
    transform: {
      jsx: { runtime: "automatic" },
      define: { "process.env.NODE_ENV": '"production"' },
    },
    write: true,
    output: { file: browserFile, format: "iife", name: "__hubFixture" },
    logLevel: "warn",
  });

  return import(`${pathToFileURL(nodeFile).href}?t=${Date.now()}`);
}

function htmlDocument(markup, props) {
  const css = ["globals.css", "edition.css", "hub.css"]
    .map((name) => readFileSync(path.join(ROOT, "src", "app", name), "utf8"))
    .join("\n");
  const safeProps = JSON.stringify(props).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>caughtUp hub fixture</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS_HREF}">
<style>
:root {
  --font-display: "Playfair Display";
  --font-body: "Libre Caslon Text";
  --font-ui: "Libre Franklin";
}
${css}
</style>
</head>
<body>
<div id="hub-root">${markup}</div>
<script>window.__HUB_FIXTURE__ = ${safeProps};</script>
<script src="/client.js"></script>
</body>
</html>
`;
}

function placeholderPhoto() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
<rect width="1200" height="800" fill="#d7d0c2"/>
<rect x="120" y="160" width="960" height="480" fill="#3a4552"/>
</svg>`;
}

/** Local server: the three pages, the client bundle, and a fake DELETE /api/votes. */
function startServer(files) {
  const state = { deletes: [], failNext: false };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.local");
    if (url.pathname === "/api/votes" && req.method === "DELETE") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        state.deletes.push({ contentType: req.headers["content-type"], body });
        const status = state.failNext ? 500 : 200;
        state.failNext = false;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(status === 200 ? '{"deleted":1}' : '{"error":"server_error"}');
      });
      return;
    }
    const file = files[url.pathname];
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": file.type });
    res.end(readFileSync(file.path));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, state, origin: `http://127.0.0.1:${port}` });
    });
  });
}

async function loadPlaywright() {
  const bin = execFileSync(
    "npx",
    ["-y", "-p", `playwright@${PLAYWRIGHT_VERSION}`, "sh", "-c", "command -v playwright"],
    { cwd: CACHE, encoding: "utf8" },
  ).trim();
  const pkgDir = path.dirname(realpathSync(bin));
  return import(pathToFileURL(path.join(pkgDir, "index.mjs")).href);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function openPage(browser, origin, name, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  await page.route("https://pbs.twimg.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: placeholderPhoto() }),
  );
  await page.goto(`${origin}/${name}.html`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__HYDRATED__ === true, { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  page.hydrationErrors = errors;
  return page;
}

/** BR2: no horizontal scroll, and every hub link and button at least 44px tall and 44px wide. */
async function checkPhoneLayout(page, label) {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  check(scrollWidth <= PHONE_WIDTH, `${label}: scrollWidth ${scrollWidth} > ${PHONE_WIDTH}`);

  const small = await page.evaluate((min) => {
    const selector = [
      ".hub-folio a",
      ".hub-account-trigger",
      ".hub-account-panel a",
      ".hub-account-panel button",
      ".hub-pager a",
      ".hub-filter a",
      ".hub-latest a",
      ".hub-cell a",
      ".hub-toc a",
      ".hub-controls button",
      ".hub-signout button",
    ].join(", ");
    return Array.from(document.querySelectorAll(selector))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0)
      .filter(({ box }) => box.height < min || box.width < min)
      .map(({ el, box }) => `${el.className || el.tagName} "${el.textContent?.trim()}" ${box.width.toFixed(1)}x${box.height.toFixed(1)}px`);
  }, MIN_TARGET_PX);
  check(small.length === 0, `${label}: targets under ${MIN_TARGET_PX}px: ${small.join("; ")}`);
  return scrollWidth;
}

/** Settings stat labels and numbers stay inside their own cell, clear of the dividers. */
async function checkStatLabels(browser, origin, width) {
  const page = await openPage(browser, origin, "settings", width);
  const problems = await page.evaluate(() => {
    const out = [];
    for (const stat of document.querySelectorAll(".hub-stat")) {
      const cell = stat.getBoundingClientRect();
      const left = cell.left + (parseFloat(getComputedStyle(stat).borderLeftWidth) || 0);
      for (const el of stat.querySelectorAll(".hub-label, .hub-stat-num")) {
        const box = el.getBoundingClientRect();
        const text = el.textContent?.trim();
        if (el.scrollWidth > el.clientWidth + 0.5) out.push(`"${text}" overflows its box (${el.scrollWidth} > ${el.clientWidth})`);
        for (const span of el.querySelectorAll("span")) {
          const inner = span.getBoundingClientRect();
          if (inner.width === 0) continue;
          if (inner.left < left - 0.5 || inner.right > cell.right + 0.5) out.push(`"${span.textContent}" crosses its cell edge`);
        }
        if (box.left < left - 0.5 || box.right > cell.right + 0.5) out.push(`"${text}" crosses its cell edge`);
      }
    }
    const tops = [...document.querySelectorAll(".hub-stat-num")].map((el) => Math.round(el.getBoundingClientRect().top));
    if (new Set(tops).size > 1) out.push(`numbers not aligned (${tops.join(", ")})`);
    return out;
  });
  check(problems.length === 0, `settings-${width}: stat labels: ${problems.join("; ")}`);
  await page.close();
}

async function checkMenuInViewport(page, width, label) {
  const box = await page.locator(".hub-account-panel").boundingBox();
  check(box !== null, `${label}: account panel not visible`);
  check(box.x >= 0 && box.x + box.width <= width + 0.5, `${label}: account panel outside the viewport`);
}

async function shoot(page, file) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, file), fullPage: true });
  console.log(`${path.relative(ROOT, path.join(OUT, file))}`);
}

/** Real clicks on the hydrated settings controls, against the fake route. */
async function checkSettingsWiring(browser, origin, state) {
  const page = await openPage(browser, origin, "settings", 1440);
  const rows = page.locator("li[data-vote-id]");
  const before = await rows.count();
  check(before > 1, "settings: expected recent taps in the fixture");
  const firstId = await rows.first().getAttribute("data-vote-id");

  state.deletes.length = 0;
  await page.locator(`button[data-remove-vote-id="${firstId}"]`).click();
  await page.waitForFunction((id) => !document.querySelector(`li[data-vote-id="${id}"]`), firstId);
  check(state.deletes.length === 1, "remove: expected one DELETE");
  check(state.deletes[0].body === JSON.stringify({ id: firstId }), "remove: wrong body");
  check(state.deletes[0].contentType === "application/json", "remove: wrong content type");
  check((await page.evaluate(() => window.__HUB_REFRESHES__)) === 1, "remove: router.refresh not called");

  state.failNext = true;
  const secondId = await rows.first().getAttribute("data-vote-id");
  await page.locator(`button[data-remove-vote-id="${secondId}"]`).click();
  await page.getByText("Could not remove that tap.").waitFor();
  check((await page.locator(`li[data-vote-id="${secondId}"]`).count()) === 1, "remove failure: row left the list");

  state.deletes.length = 0;
  await page.getByRole("button", { name: "Reset all taste taps" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Reset all taste taps" }).waitFor();
  check(state.deletes.length === 0, "reset: the first press or Cancel sent a request");

  await page.getByRole("button", { name: "Reset all taste taps" }).click();
  await page.getByRole("button", { name: "Confirm reset" }).click();
  await page.waitForFunction(() => document.querySelectorAll("li[data-vote-id]").length === 0);
  check(state.deletes.length === 1, "reset: expected one DELETE");
  check(state.deletes[0].body === JSON.stringify({ all: true }), "reset: wrong body");
  check((await page.evaluate(() => window.__HUB_REFRESHES__)) === 2, "reset: router.refresh not called");
  check(page.hydrationErrors.length === 0, `settings: console errors: ${page.hydrationErrors.join(" | ")}`);
  await page.close();
  console.log("settings wiring passed: remove, remove failure, cancel, confirm reset");
}

/** The settings rail's aria-current follows the URL hash on load and on hashchange. */
async function checkRailFollowsHash(browser, origin) {
  const page = await openPage(browser, origin, "settings", 1440);
  const currentIs = (href) =>
    page.waitForFunction(
      (want) => document.querySelector('.hub-toc a[aria-current="page"]')?.getAttribute("href") === want,
      href,
      { timeout: 5_000 },
    );
  await currentIs("#schedule");
  await page.goto(`${origin}/settings.html#account`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__HYDRATED__ === true, { timeout: 10_000 });
  await currentIs("#account");
  await page.evaluate(() => { window.location.hash = "#sections"; });
  await currentIs("#sections");
  await page.evaluate(() => history.back());
  await currentIs("#account");
  await page.locator('.hub-toc a[href="#taste"]').click();
  await currentIs("#taste");
  check((await page.locator('.hub-toc a[aria-current="page"]').count()) === 1, "rail: more than one current item");
  check(page.hydrationErrors.length === 0, `rail: console errors: ${page.hydrationErrors.join(" | ")}`);
  await page.close();
  console.log("rail hash passed: load, hashchange, back, click");
}

/** The account menu opens from the keyboard with no script of its own. */
async function checkMenuKeyboard(browser, origin) {
  const page = await openPage(browser, origin, "edition", 1440);
  await page.locator(".hub-account-trigger").focus();
  await page.keyboard.press("Enter");
  check(await page.locator("details.hub-account").evaluate((el) => el.open), "menu: Enter did not open");
  await page.keyboard.press("Enter");
  check(!(await page.locator("details.hub-account").evaluate((el) => el.open)), "menu: Enter did not close");
  await page.close();
  console.log("menu keyboard passed");
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const { createHubElement, loadHubFixture } = await bundleEntries();
  const files = { "/client.js": { path: path.join(CACHE, "client.js"), type: "text/javascript" } };
  for (const name of PAGES) {
    const props = await loadHubFixture(name);
    const htmlPath = path.join(CACHE, `${name}.html`);
    writeFileSync(htmlPath, htmlDocument(renderToString(createHubElement(props)), props));
    files[`/${name}.html`] = { path: htmlPath, type: "text/html; charset=utf-8" };
  }

  const { server, state, origin } = await startServer(files);
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
  try {
    for (const width of WIDTHS) {
      const edition = await openPage(browser, origin, "edition", width);
      if (width === PHONE_WIDTH) await checkPhoneLayout(edition, "edition-390");
      await shoot(edition, `edition-${width}.png`);

      await edition.locator(".hub-account-trigger").click();
      check(await edition.locator("details.hub-account").evaluate((el) => el.open), "menu did not open");
      const latestItem = await edition.locator('.hub-account-link[href="/"]').innerText();
      check(latestItem.includes("Fri, Nov 27 · Morning"), `menu: Latest edition does not name the newest: ${latestItem}`);
      check(latestItem.includes("Reading: Tue, Nov 24 · Evening"), `menu: Reading line missing: ${latestItem}`);
      await checkMenuInViewport(edition, width, `menu-${width}`);
      if (width === PHONE_WIDTH) await checkPhoneLayout(edition, "menu-390");
      await shoot(edition, `menu-${width}.png`);
      check(edition.hydrationErrors.length === 0, `edition: console errors: ${edition.hydrationErrors.join(" | ")}`);
      await edition.close();

      const archive = await openPage(browser, origin, "archive", width);
      check(
        (await archive.locator('article[data-archive-date="2026-11-26"]').count()) === 0,
        "archive: gap day rendered",
      );
      check(
        (await archive.locator('article[data-archive-date="2026-11-27"]').textContent()).includes("Arrives at 6:30 PM CT"),
        "archive: pending evening missing",
      );
      if (width === PHONE_WIDTH) await checkPhoneLayout(archive, "archive-390");
      await shoot(archive, `archive-${width}.png`);
      await archive.close();

      const settings = await openPage(browser, origin, "settings", width);
      await settings.getByRole("button", { name: "Reset all taste taps" }).click();
      await settings.getByRole("button", { name: "Confirm reset" }).waitFor();
      check(state.deletes.length === 0, "settings: opening the confirm sent a request");
      if (width === PHONE_WIDTH) await checkPhoneLayout(settings, "settings-390");
      await shoot(settings, `settings-${width}.png`);
      await settings.close();
    }

    for (const width of STAT_WIDTHS) await checkStatLabels(browser, origin, width);
    console.log(`stat labels passed at ${STAT_WIDTHS.join(", ")}`);

    await checkSettingsWiring(browser, origin, state);
    await checkMenuKeyboard(browser, origin);
    await checkRailFollowsHash(browser, origin);
    console.log(`BR2 passed: scrollWidth <= ${PHONE_WIDTH} and targets >= ${MIN_TARGET_PX}px at ${PHONE_WIDTH}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
