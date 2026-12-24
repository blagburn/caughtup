# Edition runner (BYOK)

Standalone CLI that generates a caughtUp edition from read-only X data and your own LLM keys, then publishes via `POST /api/editions`. Contract: [`specs/edition-runner.md`](../specs/edition-runner.md).

Matt’s production routine outside this repo is unchanged; this path is for self-hosters.

## Prerequisites

- Node.js 22+ (same as the main app)
- `npm ci` at the repo root (reuses `ajv` from the app — no extra runtime deps)
- caughtUp deployed with `CAUGHTUP_PUBLISH_TOKEN` (≥ 64 chars) and publisher DB configured
- X Developer **read-only** bearer token and numeric user id to read a timeline
- LLM API key: xAI (default), OpenAI, or Anthropic

## Setup

1. Copy examples:

   ```bash
   cp runner/setup.example.json runner/setup.json
   cp runner/seen-stories.example.json runner/seen-stories.json
   ```

   Both filenames are gitignored.

2. Export secrets (never commit these):

   | Variable | Used for |
   | --- | --- |
   | `APP_ORIGIN` | Your app URL |
   | `CAUGHTUP_PUBLISH_TOKEN` | Publish + optional taste GET |
   | `X_API_ROOT` | X API v2 HTTPS origin including `/2` suffix (see [X API docs](https://docs.x.com/)) |
   | `X_API_BEARER` | Read-only app bearer |
   | `X_USER_ID` | Account whose timeline is read |
   | `XAI_API_KEY` | Default LLM (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` if you change `llm` in setup) |

3. Edit `runner/setup.json` section titles or set `"tasteUrl": true` to call `GET /api/taste?days=30` before generation.

## Run locally

```bash
# Validate a fixture without network
npm run generate:edition -- --dry-run --fixture tests/fixtures/edition-b.json

# Live run (morning slot from setup)
npm run generate:edition -- --setup runner/setup.json --slot morning
```

## Schedule

### cron on a VPS

Twice daily near 6:30 AM / 6:30 PM **America/Chicago** (adjust for DST). Example crontab entries use UTC — verify with `TZ=America/Chicago date` when you deploy.

### GitHub Actions

Copy [`.github/workflows/generate-edition.example.yml`](../.github/workflows/generate-edition.example.yml) to `generate-edition.yml`, set repository secrets listed in that file, and enable the workflow. The example uses `workflow_dispatch` plus a coarse UTC cron; comments in the workflow explain DST vs fixed UTC.

## Failure modes

| Symptom | Likely cause |
| --- | --- |
| `validation_failed` | LLM output does not match `edition.schema.json` or extra rules; omit `style` |
| `401` on publish | Wrong or short `CAUGHTUP_PUBLISH_TOKEN` |
| `409 conflict` | Edition already published for that date/slot with different payload |
| `429 rate_limited` | More than 10 publish/taste requests per minute from one IP |
| `503 unavailable` | Publisher DB URL unset on the server |
| X fetch errors | Bad bearer, wrong `X_API_ROOT`, or rate limit from X |
| Seen file not updated | Publish returned `200` (replay) or non-201 status |

## Rate limits

- **App:** 10 requests per 60 seconds per client IP shared by `POST /api/editions` and `GET /api/taste`. Run at most one publish per cron invocation.
- **X:** Follow your developer tier caps; the runner requests one timeline per run.

## Seen stories

`runner/seen-stories.json` tracks story keys you have already published. Keys listed there get a `newSince` line on the next edition. The file updates **only** after HTTP `201` from publish.

To bootstrap from zero, start with `{ "storyKeys": [] }` or copy the example. There is no automatic import from the web archive (owner session required).