import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  disallowedEmailsIn,
  disallowedSupabaseUrlsIn,
  disallowedXUserIdLiteralsIn,
  hasTrademark,
  privacyGuardLabels,
} from "./privacy-guards";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const X_GUARD_SCRIPT = path.join(REPO_ROOT, "scripts", "check-no-x-writes.sh");

const SKIP_DIRS = new Set([
  ".git",
  ".next",
  "node_modules",
  "out",
  "build",
]);

const SKIP_FILES = new Set([
  "package-lock.json",
  "tsconfig.tsbuildinfo",
]);

const PRIVACY_ROOTS = [
  "src",
  "tests",
  "specs",
  "scripts",
  "runner",
  "supabase",
];

const X_USER_ID_ROOTS = ["src", "supabase", "runner", "scripts"];

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    // Standing rule: never open or read any .env* file.
    if (name.startsWith(".env")) continue;
    if (SKIP_DIRS.has(name)) continue;

    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else if (st.isFile() && !SKIP_FILES.has(name)) {
      out.push(full);
    }
  }
  return out;
}

function scanPrivacyRoots(
  roots: string[],
  options?: { xUserIds?: boolean },
): string[] {
  const offenders: string[] = [];
  for (const dir of roots) {
    const root = path.join(REPO_ROOT, dir);
    const files = walkFiles(root);
    for (const filePath of files) {
      const rel = path.relative(REPO_ROOT, filePath);
      const text = readFileSync(filePath, "utf8");

      for (const email of disallowedEmailsIn(text)) {
        offenders.push(`${rel}: ${privacyGuardLabels.email} (${email})`);
      }
      for (const url of disallowedSupabaseUrlsIn(text)) {
        offenders.push(`${rel}: ${privacyGuardLabels.supabase} (${url})`);
      }
      if (options?.xUserIds) {
        for (const id of disallowedXUserIdLiteralsIn(text)) {
          offenders.push(`${rel}: ${privacyGuardLabels.xUserId} (${id})`);
        }
      }
      if (hasTrademark(text)) {
        offenders.push(`${rel}: ${privacyGuardLabels.trademark}`);
      }
    }
  }
  return offenders;
}

describe("repository X-write & secret-literal hygiene (AT-24)", () => {
  it("passes scripts/check-no-x-writes.sh across the repository (AT-24)", () => {
    const res = spawnSync("bash", [X_GUARD_SCRIPT], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(res.status, res.stderr || res.stdout).toBe(0);
  });

  it("contains no 64-hex secret-looking literal or postgres:// URL with embedded password anywhere in the repo (AT-24)", () => {
    const hex64Pattern = new RegExp("\\b[0-9a-fA-F]{64}\\b");
    const pgPasswordUrlPattern = new RegExp(
      "postgres(?:ql)?://[^/\\s:@\"'`]+:[^@\\s/\"'`]+@",
      "i",
    );

    const files = walkFiles(REPO_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const filePath of files) {
      const rel = path.relative(REPO_ROOT, filePath);
      const text = readFileSync(filePath, "utf8");
      if (hex64Pattern.test(text)) {
        offenders.push(`${rel}: 64-hex literal`);
      }
      if (pgPasswordUrlPattern.test(text)) {
        offenders.push(`${rel}: postgres URL with password`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("contains no personal identifiers, production URLs, or reserved trademark names in app code", () => {
    const offenders = scanPrivacyRoots(PRIVACY_ROOTS, { xUserIds: false });
    for (const dir of X_USER_ID_ROOTS) {
      const root = path.join(REPO_ROOT, dir);
      for (const filePath of walkFiles(root)) {
        const rel = path.relative(REPO_ROOT, filePath);
        const text = readFileSync(filePath, "utf8");
        for (const id of disallowedXUserIdLiteralsIn(text)) {
          offenders.push(`${rel}: ${privacyGuardLabels.xUserId} (${id})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("uses no Supabase service-role key, no NEXT_PUBLIC_ publish secrets, and never imports publisher DB in client components", () => {
    const srcFiles = walkFiles(path.join(REPO_ROOT, "src"));
    for (const filePath of srcFiles) {
      const rel = path.relative(REPO_ROOT, filePath);
      const text = readFileSync(filePath, "utf8");

      expect(text, rel).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(text, rel).not.toContain("NEXT_PUBLIC_CAUGHTUP_PUBLISH");

      if (/^["']use client["']/m.test(text)) {
        expect(text, rel).not.toContain("db/publisher");
      }
    }
  });
});