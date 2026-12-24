import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "check-no-x-writes.sh");
const FIXTURE_DIR = path.join(REPO_ROOT, "scripts", "__fixtures__", "x-write");
const FIXTURE_FILE = path.join(FIXTURE_DIR, "forbidden-sample.js");
const SRC_DIR = path.join(REPO_ROOT, "src");

function runGuard(args: readonly string[]) {
  return spawnSync("bash", [SCRIPT_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
}

describe("scripts/check-no-x-writes.sh (spec AT-6)", () => {
  it("exits 1 when pointed at scripts/__fixtures__/x-write (AT-6 verbatim)", () => {
    const fixtureContent = readFileSync(FIXTURE_FILE, "utf8");
    expect(fixtureContent).toContain(
      'fetch("https://api.x.com/2/tweets", {method:"POST"})',
    );
    expect(fixtureContent).toContain("create_posts");

    expect(existsSync(SCRIPT_PATH)).toBe(true);
    const res = runGuard(["scripts/__fixtures__/x-write"]);
    expect(res.status).toBe(1);
  });

  it("exits 0 when pointed at src/ (AT-6 verbatim)", () => {
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(SRC_DIR)).toBe(true);
    const res = runGuard(["src"]);
    expect(res.status).toBe(0);
  });

  it("exits 0 with no arguments on the repository while ignoring specs/ and scripts/__fixtures__/", () => {
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    const res = runGuard([]);
    expect(res.status).toBe(0);
  });

  it("rejects forbidden X hosts, write paths, and MCP write tool names case-insensitively", () => {
    expect(existsSync(SCRIPT_PATH)).toBe(true);

    const snippets: readonly string[] = [
      "https://API.TWITTER.COM/2/users/by",
      "https://upload.twitter.com/1.1/media/upload.json",
      "https://UPLOAD.X.COM/i/media",
      "POST /2/users/123/likes",
      "POST /2/users/123/retweets",
      "POST /2/users/123/following",
      "POST /2/dm_conversations/with/456/messages",
      "GET /2/dm_events",
      'fetch("/2/users/1/bookmarks", { method: "DELETE" })',
      "POST /1.1/statuses/update.json",
      "tool: create_post",
      "tool: DELETE_POST",
      "tool: like_post",
      "tool: unlike_post",
      "tool: repost",
      "tool: retweet",
      "tool: follow_user",
      "tool: unfollow_user",
      "tool: Send_DM",
      "tool: create_dm",
      "tool: dm_send",
      "tool: XCHAT_SEND",
    ];

    const tempRoot = mkdtempSync(path.join(tmpdir(), "caughtup-x-guard-"));
    try {
      const cleanFile = path.join(tempRoot, "sample.ts");
      writeFileSync(
        cleanFile,
        'export const greeting = "strictly read-only edition reader";\n',
        "utf8",
      );
      expect(runGuard([tempRoot]).status).toBe(0);

      for (const snippet of snippets) {
        writeFileSync(cleanFile, `// ${snippet}\n`, "utf8");
        expect(runGuard([tempRoot]).status).toBe(1);
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
  it("bites on each fix-round-1 pattern on its own, and the fixture carries every one", () => {
    // [snippet as it appears in the fixture, token the guard must report]
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["POST /1.1/favorites/create.json", "/1.1/favorites/create"],
      ["POST /1.1/friendships/create.json", "/1.1/friendships/create"],
      ["POST /1.1/direct_messages/new.json", "/1.1/direct_messages"],
      ["POST /1.1/statuses/retweet/123.json", "/1.1/statuses/retweet"],
      ["import { TwitterApi } from 'twitter-api-v2'", "twitter-api-v2"],
      ["import { Client } from 'twitter-api-sdk'", "twitter-api-sdk"],
      ["import { Scraper } from 'agent-twitter-client'", "agent-twitter-client"],
      ["operationName: 'CreateTweet'", "CreateTweet"],
      ["operationName: 'FavoriteTweet'", "FavoriteTweet"],
      ["operationName: 'CreateRetweet'", "CreateRetweet"],
      ["operationName: 'DeleteTweet'", "DeleteTweet"],
    ];

    const fixtureContent = readFileSync(FIXTURE_FILE, "utf8");
    const tempRoot = mkdtempSync(path.join(tmpdir(), "caughtup-x-guard-r1-"));
    try {
      const probe = path.join(tempRoot, "probe.ts");
      for (const [snippet, token] of cases) {
        expect(fixtureContent).toContain(snippet);

        for (const variant of [snippet, snippet.toLowerCase(), snippet.toUpperCase()]) {
          writeFileSync(probe, `// ${variant}\n`, "utf8");
          const res = runGuard([tempRoot]);
          expect(res.status, variant).toBe(1);
          // The guard prints the matched token; it must be the new pattern
          // itself, not an older, shorter one such as "retweet".
          expect(res.stderr.toLowerCase(), variant).toContain(`:${token.toLowerCase()}`);
        }
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
