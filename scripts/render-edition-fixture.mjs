#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { renderToString } from "react-dom/server";
import { build } from "rolldown";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "node_modules", ".cache", "render-edition-fixture");
const OUT = path.join(ROOT, "verify", "pictures");
const PLAYWRIGHT_VERSION = "1.65.1";
const PHONE_WIDTH = 390;
const SHIFT_TOLERANCE_PX = 2;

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

const nextLinkStub = {
  name: "edition-fixture-next-link-stub",
  resolveId(id) {
    return id === "next/link" ? "\0edition-next-link" : null;
  },
  load(id) {
    return id === "\0edition-next-link" ? NEXT_LINK_STUB : null;
  },
};

async function bundleEntries() {
  const entry = path.join(ROOT, "scripts", "render-edition-fixture.entry.tsx");
  const nodeFile = path.join(CACHE, "entry.node.mjs");
  const browserFile = path.join(CACHE, "client.js");

  await build({
    input: entry,
    platform: "node",
    external: [/^react(-dom)?(\/.*)?$/],
    plugins: [nextLinkStub],
    resolve: { alias: { "@": path.join(ROOT, "src") } },
    transform: { jsx: { runtime: "automatic" } },
    write: true,
    output: { file: nodeFile, format: "esm" },
    logLevel: "warn",
  });

  await build({
    input: entry,
    platform: "browser",
    plugins: [nextLinkStub],
    resolve: { alias: { "@": path.join(ROOT, "src") } },
    transform: {
      jsx: { runtime: "automatic" },
      define: { "process.env.NODE_ENV": '"production"' },
    },
    write: true,
    output: { file: browserFile, format: "iife", name: "__editionFixture" },
    logLevel: "warn",
  });

  return import(`${pathToFileURL(nodeFile).href}?t=${Date.now()}`);
}

function htmlDocument(markup, payload) {
  const globals = readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");
  const edition = readFileSync(path.join(ROOT, "src", "app", "edition.css"), "utf8");
  const safePayload = JSON.stringify(payload).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>caughtUp edition fixture</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS_HREF}">
<style>
:root {
  --font-display: "Playfair Display";
  --font-body: "Libre Caslon Text";
  --font-ui: "Libre Franklin";
}
${globals}
${edition}
</style>
</head>
<body>
<div id="edition-root">${markup}</div>
<script>window.__EDITION_PAYLOAD__ = ${safePayload};</script>
<script src="./client.js"></script>
</body>
</html>
`;
}

function placeholderPhoto(url) {
  if (url.includes("Fixture_Side")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
<rect width="1200" height="900" fill="#d7d0c2"/>
<rect x="80" y="140" width="1040" height="620" fill="#3a4552"/>
<polyline points="140,260 360,320 560,410 780,520 1040,650" fill="none" stroke="#c94a38" stroke-width="18"/>
<text x="600" y="240" font-family="Helvetica, Arial, sans-serif" font-size="64" font-weight="700" fill="#f6f3ea" text-anchor="middle">49,812</text>
</svg>`;
  }
  if (url.includes("Fixture_Grid")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
<rect width="1200" height="900" fill="#cfd6da"/>
<rect x="380" y="90" width="440" height="720" rx="44" fill="#232830"/>
<rect x="415" y="150" width="370" height="590" rx="20" fill="#eef1f3"/>
<rect x="455" y="230" width="290" height="64" rx="12" fill="#1f3a5f"/>
<rect x="455" y="330" width="240" height="44" rx="10" fill="#b9c3c9"/>
<rect x="455" y="400" width="270" height="44" rx="10" fill="#b9c3c9"/>
</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="800" viewBox="0 0 1600 800">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#b9c3c9"/><stop offset="1" stop-color="#e4dfd2"/></linearGradient></defs>
<rect width="1600" height="800" fill="url(#sky)"/>
<rect x="160" y="220" width="420" height="580" fill="#6f6a60"/>
<rect x="640" y="120" width="360" height="680" fill="#55524b"/>
<rect x="1060" y="260" width="400" height="540" fill="#7d776b"/>
<rect x="700" y="200" width="240" height="120" fill="#1f3a5f"/>
<text x="820" y="275" font-family="Helvetica, Arial, sans-serif" font-size="56" font-weight="700" fill="#f6f3ea" text-anchor="middle">+17%</text>
</svg>`;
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

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function triggerLazyImages(page) {
  await page.evaluate(() => {
    for (const img of document.querySelectorAll("img")) {
      img.scrollIntoView({ behavior: "instant", block: "center" });
    }
    window.scrollTo(0, 0);
  });
}

async function waitForLoadedImages(page, expectedCount) {
  await triggerLazyImages(page);
  await page.waitForFunction(
    (count) => {
      const imgs = Array.from(document.querySelectorAll("img"));
      return (
        imgs.length === count &&
        imgs.every((img) => img.complete && img.naturalWidth > 0)
      );
    },
    expectedCount,
    { timeout: 10_000 },
  );
}

async function assert404Hide(browser, htmlPath, options) {
  const { label, brokenPattern, expectedSurvivingCount, checkRemoved } = options;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const hydrated = deferred();
  await page.exposeFunction("__notifyHydrated", () => hydrated.resolve());

  await page.route("https://pbs.twimg.com/**", async (route) => {
    await hydrated.promise;
    const url = route.request().url();
    if (url.includes(brokenPattern)) {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "Not Found" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: placeholderPhoto(url),
    });
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__HYDRATED__ === true, { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  await triggerLazyImages(page);

  try {
    await page.waitForFunction(
      (count) => {
        const imgs = Array.from(document.querySelectorAll("img"));
        return (
          imgs.length === count &&
          imgs.every((img) => img.complete && img.naturalWidth > 0)
        );
      },
      expectedSurvivingCount,
      { timeout: 5_000 },
    );
  } catch {
    const state = await page.evaluate(() =>
      Array.from(document.querySelectorAll("img")).map((img) => ({
        className: img.className,
        src: img.src,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      })),
    );
    await page.close();
    throw new Error(
      `AT-10 (${label}): expected ${expectedSurvivingCount} surviving loaded image(s), got ${JSON.stringify(state)}`,
    );
  }

  const result = await page.evaluate(checkRemoved);
  if (!result.ok) {
    throw new Error(`AT-10 (${label}): ${result.reason}`);
  }

  const brokenRemnants = await page.evaluate(() =>
    Array.from(document.querySelectorAll("img")).filter(
      (img) => !img.complete || img.naturalWidth === 0,
    ).length,
  );
  if (brokenRemnants !== 0) {
    throw new Error(`AT-10 (${label}): found ${brokenRemnants} broken <img> remnant(s)`);
  }

  await page.close();
  console.log(`AT-10 passed (${label}): 404 image hidden, ${expectedSurvivingCount} neighbor photo(s) intact`);
}

async function assertNoLayoutShift(browser, htmlPath) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const releaseImages = deferred();

  await page.route("https://pbs.twimg.com/**", async (route) => {
    await releaseImages.promise;
    const url = route.request().url();
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: placeholderPhoto(url),
    });
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__HYDRATED__ === true, { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);

  const measure = () =>
    page.evaluate(() => {
      const leadImg = document.querySelector(".ed-photo-img");
      const leadHeadline = document.querySelector(".ed-story--lead .ed-headline");
      const thumbImg = document.querySelector(".ed-thumb-img");
      const thumbArticle = thumbImg?.closest("article");
      const thumbHeadline = thumbArticle?.querySelector(".ed-headline");
      return {
        leadImgHeight: leadImg ? leadImg.getBoundingClientRect().height : 0,
        leadHeadlineTop: leadHeadline
          ? leadHeadline.getBoundingClientRect().top + window.scrollY
          : null,
        thumbImgHeight: thumbImg ? thumbImg.getBoundingClientRect().height : 0,
        thumbHeadlineTop: thumbHeadline
          ? thumbHeadline.getBoundingClientRect().top + window.scrollY
          : null,
      };
    });

  const before = await measure();
  if (before.leadImgHeight <= 0) {
    throw new Error(`AT-11: lead photo height before load was ${before.leadImgHeight} (expected > 0 from aspect-ratio)`);
  }
  if (before.thumbImgHeight <= 0) {
    throw new Error(`AT-11: thumb photo height before load was ${before.thumbImgHeight} (expected > 0 from aspect-ratio)`);
  }
  if (before.leadHeadlineTop === null || before.thumbHeadlineTop === null) {
    throw new Error("AT-11: could not locate lead or thumb headline");
  }

  releaseImages.resolve();
  await waitForLoadedImages(page, 3);

  const after = await measure();
  const leadImgShift = Math.abs(after.leadImgHeight - before.leadImgHeight);
  const leadHeadlineShift = Math.abs(after.leadHeadlineTop - before.leadHeadlineTop);
  const thumbImgShift = Math.abs(after.thumbImgHeight - before.thumbImgHeight);
  const thumbHeadlineShift = Math.abs(after.thumbHeadlineTop - before.thumbHeadlineTop);

  if (
    leadImgShift > SHIFT_TOLERANCE_PX ||
    leadHeadlineShift > SHIFT_TOLERANCE_PX ||
    thumbImgShift > SHIFT_TOLERANCE_PX ||
    thumbHeadlineShift > SHIFT_TOLERANCE_PX
  ) {
    throw new Error(
      `AT-11: layout shift exceeded ${SHIFT_TOLERANCE_PX}px ` +
        `(leadImg=${leadImgShift.toFixed(2)}, leadHeadline=${leadHeadlineShift.toFixed(2)}, ` +
        `thumbImg=${thumbImgShift.toFixed(2)}, thumbHeadline=${thumbHeadlineShift.toFixed(2)})`,
    );
  }

  await page.close();
  console.log(
    `AT-11 passed: lead ${before.leadImgHeight.toFixed(1)}->${after.leadImgHeight.toFixed(1)}px, ` +
      `thumb ${before.thumbImgHeight.toFixed(1)}->${after.thumbImgHeight.toFixed(1)}px`,
  );
}

async function shoot(browser, htmlPath, pngPath, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await page.route("https://pbs.twimg.com/**", (route) => {
    const url = route.request().url();
    return route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: placeholderPhoto(url),
    });
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__HYDRATED__ === true, { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  await waitForLoadedImages(page, 3);

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  if (scrollWidth > width) {
    throw new Error(`${path.basename(pngPath)}: scrollWidth ${scrollWidth} > ${width} (horizontal scroll)`);
  }
  await page.screenshot({ path: pngPath, fullPage: true });
  await page.close();
  console.log(`${path.relative(ROOT, pngPath)}  (scrollWidth ${scrollWidth} <= ${width})`);
}

async function main() {
  mkdirSync(CACHE, { recursive: true });

  const { createEditionElement } = await bundleEntries();
  const fixture = JSON.parse(
    readFileSync(path.join(ROOT, "tests", "fixtures", "edition-b.json"), "utf8"),
  );

  const htmlPath = path.join(CACHE, "pictures-fixture.html");
  writeFileSync(htmlPath, htmlDocument(renderToString(createEditionElement(fixture)), fixture));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
  try {
    await assert404Hide(browser, htmlPath, {
      label: "404 side thumb",
      brokenPattern: "Fixture_Side-01",
      expectedSurvivingCount: 2,
      checkRemoved: () => {
        const articles = Array.from(document.querySelectorAll("article"));
        const side = articles.find((el) =>
          el.textContent?.includes("Dow falls 1,100 and closes below 50,000"),
        );
        if (!side) return { ok: false, reason: "side story article not found" };
        if (side.querySelector("img, .ed-thumb, .ed-photo, figure")) {
          return { ok: false, reason: "404 side story still has photo/thumb markup" };
        }
        if (!document.querySelector(".ed-photo-img")) {
          return { ok: false, reason: "neighboring lead photo disappeared" };
        }
        return { ok: true };
      },
    });

    await assert404Hide(browser, htmlPath, {
      label: "404 lead photo",
      brokenPattern: "Fixture_Lead-01",
      expectedSurvivingCount: 2,
      checkRemoved: () => {
        const leadBlock = document.querySelector(".ed-front-lead");
        if (!leadBlock) return { ok: false, reason: ".ed-front-lead not found" };
        if (leadBlock.querySelector("img, .ed-photo, .ed-thumb, figure, figcaption")) {
          return { ok: false, reason: "404 lead story still has figure/photo/caption markup" };
        }
        if (document.querySelectorAll(".ed-thumb-img").length !== 2) {
          return { ok: false, reason: "neighboring thumbnail photos did not stay intact" };
        }
        return { ok: true };
      },
    });

    await assertNoLayoutShift(browser, htmlPath);

    mkdirSync(OUT, { recursive: true });
    await shoot(browser, htmlPath, path.join(OUT, "pictures-1440.png"), 1440);
    await shoot(browser, htmlPath, path.join(OUT, `pictures-${PHONE_WIDTH}.png`), PHONE_WIDTH);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
