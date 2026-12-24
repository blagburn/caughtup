# Edition runner (BYOK CLI)

Status: LOCKED (Dec 20, 2026). Build to the acceptance tests in `tests/generate-edition.test.ts` and the commands in this file.

## Standing rules

Never print or echo secrets (publish token, X bearer, LLM keys). The runner is strictly read-only on X; no posting, likes, follows, or DMs. Matt's hosted external routine and `caughtup_publisher` / `POST /api/editions` semantics stay unchanged; this CLI is an OSS alternative that speaks the same publish contract.

## Scope

A Node.js CLI (`scripts/generate-edition.mjs`) that:

1. Loads non-secret config from `runner/setup.json` (see `runner/setup.example.json`).
2. Optionally fetches a taste summary (`GET ${appOrigin}/api/taste?days=30`) with the publish bearer.
3. Fetches recent posts via **read-only** X API v2 (base URL from config/env — not hard-coded in repo sources).
4. Calls a BYOK LLM (`xai`, `openai`, or `anthropic`) to produce edition JSON.
5. Sanitizes strings, applies local seen-story dedup (`newSince`), validates against `src/lib/publish/edition.schema.json` plus the same extra rules as `src/lib/publish/validate.ts` (runner **omits** `style`; server assigns style).
6. `POST ${appOrigin}/api/editions` with `Authorization: Bearer` and `Content-Type: application/json`.
7. Updates `runner/seen-stories.json` only after HTTP **201**.

No new runtime npm dependencies: `fetch`, existing `ajv` / `ajv-formats` from `node_modules`.

## Config (`runner/setup.json`)

Validated against `runner/setup.schema.json` when present.

| Field | Purpose |
| --- | --- |
| `appOrigin` | Public app URL; string or `{ "env": "APP_ORIGIN" }` |
| `publishToken` | Bearer for publish + taste; `{ "env": "CAUGHTUP_PUBLISH_TOKEN" }` |
| `timezone` | IANA zone for slot date (default `America/Chicago`) |
| `slot` | `morning` \| `evening` (overridable with `--slot`) |
| `seenStoriesPath` | JSON file `{ "storyKeys": string[] }` |
| `tasteUrl` | Optional `true` to call `GET /api/taste?days=30`; omit or `false` to skip |
| `xApi` | `apiRoot` (env ref), `bearerToken` (env ref), `userId` (env ref) — read-only user timeline |
| `llm` | `provider`, `model`, `apiKey` env ref; default provider in example is `xai` |
| `sections` | 4–6 items `{ "key", "title" }` with `key` from edition schema enum |

Gitignored: `runner/setup.json`, `runner/seen-stories.json`.

## CLI

```bash
npm run generate:edition -- [options]
```

| Flag | Meaning |
| --- | --- |
| `--setup <path>` | Config file (default `runner/setup.json`) |
| `--slot morning\|evening` | Override setup slot |
| `--dry-run` | No POST; validate and print JSON to stdout |
| `--fixture <path>` | With `--dry-run`, load edition JSON from file (skip X/LLM) |
| `--help` | Usage |

Exit `0` on success; non-zero on validation, network, or publish errors. Secrets never appear on stderr/stdout (redacted).

## Publish contract

Same as `specs/slice-2-publish-api.md`:

- `201` → new edition; merge all story `key` values from payload into seen-stories.
- `200` → identical payload replay; do **not** mutate seen-stories.
- `409` conflict / style_mismatch → fail run (no seen update).
- `401`, `429`, `503`, `500` → fail run.

Rate limit: one POST per invocation; respect 10/min per IP on the app.

## Seen stories and `newSince`

The app enforces `newSince` when a story key appeared in an **earlier stored edition**. The runner mirrors that locally: any `story.key` listed in `seenStoriesPath` must have a non-empty `newSince` before POST. On `201`, append new keys from the payload (set union, sorted stable).

## X read-only guard

Runner sources under `runner/` and `scripts/generate-edition.mjs` must pass `bash scripts/check-no-x-writes.sh` (no write hosts, paths, or client libraries in repo literals).

## GitHub Actions

Copy `.github/workflows/generate-edition.example.yml` to `generate-edition.yml` and set repository secrets documented in the workflow and `runner/README.md`.

## Acceptance tests (Vitest)

- Dry-run fixture validates against schema + extra rules.
- Seen-story helper sets `newSince` when key is known.
- LLM adapter bodies for each provider shape (no network).
- Log redaction strips bearer and API key patterns.

## Locked file lane

- `specs/edition-runner.md`
- `runner/**`
- `scripts/generate-edition.mjs`, `scripts/edition-runner-validate.mjs`
- `.github/workflows/generate-edition.example.yml`
- `tests/generate-edition.test.ts`
- `package.json` script, `README.md` runner section, `.gitignore` entries