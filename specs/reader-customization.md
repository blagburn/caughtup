# Reader customization (LOCKED)

Contract for `/settings`, session APIs, runner `GET /api/config`, and `public.reader_config`.

## Goals

- Single-tenant reader controls: sections/sources, never-miss handles, schedule + timezone, edition style mode, reading theme.
- Runner may load the same config at publish time (bearer read-only); secrets stay in env/setup files only.

## Database

Table `public.reader_config` — exactly one row, `id = 'default'`.

| Column | Type | Rules |
| --- | --- | --- |
| `sections` | `jsonb` | Array of section objects (see below) |
| `never_miss_handles` | `text[]` | Unique `@handle` values, max 32 |
| `schedule_slots` | `text[]` | 1–3 of `morning`, `midday`, `evening`; unique; sorted morning → midday → evening |
| `timezone` | `text` | IANA name, default `America/Chicago` |
| `style_mode` | `text` | `auto` \| `magazine` \| `broadsheet` \| `gazette` \| `ledger` (+ legacy `original`, `a`, `b`, and pre-migration alias values) |
| `reading_theme` | `text` | `system` \| `light` \| `dark` |
| `muted_topics` | `text[]` | Optional keywords/topics for the runner to skip |
| `editors_note` | `text` | Optional short voice/depth note for the runner (≤500 chars) |
| `updated_at` | `timestamptz` | Maintained by trigger |

Section object:

```json
{
  "id": "front",
  "label": "Front Page",
  "enabled": true,
  "xHandles": ["@SomeHandle"],
  "storyCap": 4
}
```

- `id`: one of `front`, `ai`, `baseball`, `faith`, `markets`, `people`
- `label`: 1–40 chars
- `enabled`: boolean
- `xHandles`: 0–20 handles matching `^@[A-Za-z0-9_]{1,15}$`
- `storyCap`: integer 3–5

RLS (forced):

- `authenticated` + `(select private.is_reader())`: `select`, `insert`, `update` on the singleton row
- `caughtup_publisher`: `select` only (runner `GET /api/config`)

## Edition slot `midday`

- `editions.slot` check includes `midday` (additive migration).
- `edition.schema.json` `slot` enum: `morning`, `midday`, `evening`.
- Morning/evening-only editions remain valid.

## HTTP APIs

### Session (`APP_ORIGIN` + allowlisted reader)

`GET /api/reader-config` — 200 with full stored config JSON (no extra secrets).

`PUT /api/reader-config` — JSON body same shape as GET; validates; upserts `default` row; 200 with saved config.

Auth order matches `POST /api/votes`: rate limit → Origin → `getUser()` + allowlist. No logging of body or PII.

### Bearer (`CAUGHTUP_PUBLISH_TOKEN`)

`GET /api/config` — read-only runner shape:

```json
{
  "schemaVersion": 1,
  "timezone": "America/Chicago",
  "scheduleSlots": ["morning", "evening"],
  "styleMode": "auto",
  "mutedTopics": [],
  "editorsNote": "",
  "sections": [
    { "key": "front", "title": "Front Page", "enabled": true, "xHandles": [], "storyCap": 5 }
  ],
  "neverMissHandles": []
}
```

No `readingTheme` (UI-only). No tokens, DB URLs, or emails.

## Settings UI

`/settings` — scannable blocks: sections/sources, never-miss, schedule + timezone, style + theme; client validation; save confirmation via `PUT /api/reader-config`. Linked from account menu/header.

## Runner

`scripts/generate-edition.mjs`:

- Optional `GET ${appOrigin}/api/config` with publish bearer before run.
- Merge enabled sections, handles, caps, `neverMissHandles`, `styleMode`, `timezone` over `runner/setup.json`.
- `--slot morning|midday|evening` (must appear in `scheduleSlots` when config is loaded).

## Tests

- Vitest: validation, APIs, runner merge, midday slot in publish validation.
- pgTAP: `supabase/tests/reader_config.test.sql` — RLS for reader and publisher.