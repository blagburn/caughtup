import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Fixtures are static data for the X write guard (and other checks);
      // they must never be pulled into app or test code.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/__fixtures__", "**/__fixtures__/**"],
              message: "Fixtures are static check data; never import them.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Static fixture for the X write guard; never imported or executed.
    "scripts/__fixtures__/**",
  ]),
]);

export default eslintConfig;
