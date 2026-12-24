import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// S8: importing anything under a __fixtures__ directory is a lint error.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function restrictedImportMessages(code: string, filePath: string) {
  const eslint = new ESLint({ cwd: REPO_ROOT });
  const [result] = await eslint.lintText(code, { filePath: path.join(REPO_ROOT, filePath) });
  return (result?.messages ?? []).filter((m) => m.ruleId === "no-restricted-imports");
}

describe("eslint no-restricted-imports for **/__fixtures__/** (S8)", () => {
  it("flags fixture imports from app and test code", async () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['import "../../scripts/__fixtures__/x-write/forbidden-sample.js";\n', "src/lib/probe.ts"],
      ['import { fixRound1Forbidden } from "../scripts/__fixtures__/x-write/forbidden-sample.js";\nvoid fixRound1Forbidden;\n', "tests/probe.test.ts"],
      ['export * from "./__fixtures__/data";\n', "src/probe.ts"],
    ];
    for (const [code, filePath] of cases) {
      const messages = await restrictedImportMessages(code, filePath);
      expect(messages, `${filePath}: ${code}`).toHaveLength(1);
      expect(messages[0]!.severity).toBe(2);
    }
  }, 30_000);

  it("leaves ordinary imports alone", async () => {
    const messages = await restrictedImportMessages(
      'import { safeNextPath } from "@/lib/safe-next";\nvoid safeNextPath;\n',
      "src/lib/probe.ts",
    );
    expect(messages).toHaveLength(0);
  }, 30_000);
});
