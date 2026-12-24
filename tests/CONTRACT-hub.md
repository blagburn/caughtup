# Hub and settings test contract

Locked source: `specs/hub-settings.md`, including the Nov 28 amendment at
`67e1c9dc98eae83bcbf00c9231066cc7d981d3d4`. This handoff contains tests only.
No production module, spec, dependency, database, auth gate, allowlist or RLS change is included.
PR #11 stays a draft.

## Route and page exports

| Module | Exports / call shape |
| --- | --- |
| `src/app/auth/signout/route.ts` | `POST(request): Promise<Response>`; `GET`, `HEAD`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` accept a Request and answer 405. |
| `src/app/api/votes/route.ts` | Existing `POST`, plus `DELETE(request): Promise<Response>`; other method stubs advertise `POST, DELETE`. POST keeps its behavior. |
| `src/app/page.tsx` | Default `Home()`, sync or async, redirects through `next/navigation.redirect` to the absolute `appUrl` destination. |
| `src/app/archive/page.tsx` | Default async `ArchivePage({ searchParams })`, with `searchParams: Promise<Record<string, string \| string[] \| undefined>>`. |
| `src/app/e/[date]/[slot]/page.tsx` | Existing default async page and promised params; add the folio strip and pager without changing edition content or vote ownership filters. |
| `src/app/settings/page.tsx` | Default async `SettingsPage()`. |

Pages use the real `requireMatt`; tests mock only Supabase and Next navigation at
those boundaries. The server client's `getUser()` must finish before `.from()`.
Rejected page requests make no database call. No page uses the service-role taste reader.

## Delete parser

`src/lib/taste/vote-delete-input.ts` exports:

```ts
type VoteDeleteInput = { id: string } | { all: true };
function parseVoteDeleteInput(input: unknown):
  | { ok: true; value: VoteDeleteInput }
  | { ok: false; error: "invalid_body" };
```

UUIDs keep their input case. Only canonical hyphenated UUIDs are accepted, without
spaces or braces. Own keys must match exactly one shape. DI1 sends non-objects
directly to this parser and expects `invalid_body`; VD6 sends them through the HTTP
reader and expects its existing `invalid_json` response. These are different boundaries.

## Hub modules

All these are named exports. Import paths and names are checked by the tests.

| Module | Export and input |
| --- | --- |
| `src/components/hub/FolioStrip.tsx` | `FolioStrip({ user, page, previous })`; `page` is `edition`, `archive` or `settings`; `previous` is an edition reference or null. |
| `src/components/hub/AccountMenu.tsx` | `AccountMenu({ user })`; native details/summary, escaped email, method label, monogram, fixed links and POST sign-out form. |
| `src/components/hub/EditionPager.tsx` | `EditionPager({ previous, next, nextEditionAt })`; adjacent references or null, raw ISO timestamp or null. It formats the timestamp in Central time. |
| `src/components/hub/ArchiveView.tsx` | `ArchiveView`; page composes this view with the authenticated user, edition rows and normalized slot filter. |
| `src/components/hub/SettingsView.tsx` | `SettingsView`; page composes this view with the authenticated user and settings data. |
| `src/components/hub/SettingsControls.tsx` | `SettingsControls` plus the functions below. |
| `src/lib/hub/account.ts` | `signInMethodLabel(provider: unknown): string`: Google / Email link / Signed in. |
| `src/lib/hub/editions.ts` | `readHubEditions`, `getLatestEdition`, `getAdjacentEditions`, `readAdjacentEditions`, `groupArchiveEditions`, described below. |
| `src/lib/hub/settings-data.ts` | `readSettingsData`, described below. |

A user prop needs `email?: string` and `app_metadata: { provider?: string }`;
a real Supabase User also fits. An edition reference has `{ date: string, slot: string }`.
An edition row has `{ id, date, slot, style, payload }`, matching the existing query.

`readHubEditions(supabase)` reads editions as the already-authenticated session,
selecting `id, date, slot, style, payload`, ordering date descending then slot
ascending (evening ahead of morning), with the existing archive limit of 200.
It returns `{ rows, error }`, where error is a boolean and read failures include
thrown reads. Retain raw invalid rows until each consumer applies its rule.
In particular, home must inspect the newest raw row and return archive when it is
invalid; it must never silently fall back to an older valid edition.

`getLatestEdition(rows)` returns the newest row or null, with date descending and
evening ahead of morning. An invalid newest row returns null. `getAdjacentEditions(rows,
current)` returns `{ previous, next }`, each a row or null. It accepts unsorted rows,
skips invalid rows, excludes current, and uses date then morning-before-evening chronology.
Every row used in a URL passes the existing `parseEditionParams`.

`readAdjacentEditions(supabase, current)` is what the edition page uses. It does not
read a window of recent editions. It runs two direct queries as the signed-in reader
(RLS): the nearest earlier edition (`date.lt.<date>`, plus the same date's morning when
current is evening; date descending, then slot ascending) and the nearest later one
(`date.gt.<date>`, plus the same date's evening when current is morning; date ascending,
then slot descending), each with a small limit. It picks from each result with
`getAdjacentEditions`, so invalid rows are skipped. It returns `{ previous, next, isNewest }`:
each side `{ date, slot }` or null, a failed or thrown read leaving that side null, and
`isNewest` true only when the later read succeeded and found nothing after current.

`groupArchiveEditions(rows)` skips invalid rows and returns an array of
`{ month: "YYYY-MM", dates: [{ date, morning, evening }] }`, months and dates
newest first. A cell holds its edition row or null. There are no fabricated dates.

`readSettingsData(supabase, userId, now = new Date())` reads only that server user's
votes, with `.eq("user_id", userId)` and `.gte("updated_at", cutoffISO)` for exactly
30 days. Select each vote's id, section/story keys, vote and updated_at, joined through
`editions(date, slot, payload)`. Joined fixtures use an `editions` object. Find the
matching section and story in that payload before calling the unchanged
`buildTasteSummary(rows, { windowDays: 30, now })`.
Return `{ summary, recent, loadError }`. `summary` is the existing TasteSummary;
`recent` contains at most 20 of its newest items, each extended with the matching
vote's `id`; `loadError` is a boolean. Error results and throws return zero summary
counts, no recent items and loadError true. The timestamp/id mapping must preserve
the winning vote when the summary deduplicates repeated story keys.

## Settings controls

`src/components/hub/SettingsControls.tsx` exports:

```ts
type ResetConfirmState = "idle" | "confirming";
function resetConfirmReducer(
  state: ResetConfirmState,
  action: "request" | "cancel",
): ResetConfirmState;
function removeTasteTap(id: string, fetchImpl: typeof fetch): Promise<{ ok: boolean }>;
function resetTasteTaps(fetchImpl: typeof fetch): Promise<{ ok: boolean }>;
```

Both helpers send exactly one same-origin DELETE to `/api/votes`, with JSON content
type, credentials `same-origin`, and only the requested id or `all: true`. Only a
200 response reports success. The component calls these helpers; the first reset
press and Cancel only change confirmation state and send nothing. Confirm reset
calls resetTasteTaps. Successful removal hides that row and calls router.refresh;
successful reset refreshes the counts. Failures show the spec's exact messages.

For fixture rendering the component accepts `recent` (items with at least id and
headline), `initialConfirmState?: ResetConfirmState` (default idle), and
`initialError?: "remove" | "reset"`. These are initial UI state, never permission
to issue a request during render. SC2 renders both idle and confirming and observes
that neither rendering nor the request/cancel reducer invokes fetch.

## Markup queried by the tests

These attributes make counts and rows identifiable without fixing CSS classes.
All text still uses React escaping.

- Latest banner: `<section aria-label="Latest edition">`.
- Archive date row: `<article data-archive-date="YYYY-MM-DD">`; visible slot cells
  have `data-slot="morning"` / `data-slot="evening"`. Filter links carry
  `aria-current="page"` only for the active filter.
- Settings blocks: `<section id="schedule|taste|sections|account">` in that order.
- Numeric counts: an element with `data-taste-count="total|more|less"` whose text
  is the count. Section rows use more and less counts in the same way.
- Recent tap: `<li data-vote-id="<uuid>">` containing its headline and a Remove
  button with `data-remove-vote-id="<same uuid>"`.
- Section summary: `<li data-section-key="front|ai|baseball|faith|markets|people">`.

## Acceptance ownership

| IDs | Test file |
| --- | --- |
| SO1, SO2, SO3, SO4, SO5, SO6, SO7 | `tests/auth-signout-route.test.ts` |
| VD1, VD2, VD3, VD4, VD5, VD6, VD7, VD8, VD9, VD10, VD11 | `tests/votes-delete-route.test.ts` |
| DI1 | `tests/hub-vote-delete-input.test.ts` |
| HR1, HR2, HR3, HR4 | `tests/home-redirect.test.ts` |
| HF1, HF2, HF3, HF4, HF5 | `tests/hub-folio.test.ts` |
| EP1, EP2, EP3, EP4 | `tests/hub-pager.test.ts` |
| EP1 (page integration), EP5 | `tests/edition-page.test.ts` |
| AR1, AR2, AR3, AR4, AR5, AR6, AR7, AR8 | `tests/archive-page.test.ts` |
| ST1, ST2, ST3, ST4, ST5, ST6, ST7 | `tests/settings-page.test.ts` |
| SC1, SC2, SC3 | `tests/hub-settings-controls.test.ts` |
| V13, R6 (amended 405 expectations only) | `tests/taste-votes-route.test.ts` |

BR1, BR2 and BR3 are builder-owned browser harness checks, not Vitest tests:

- BR1: fixture-only `scripts/render-hub-fixture.mjs` and
  `scripts/render-hub-fixture.entry.tsx` render edition, open menu, archive with a
  pending evening and gap day, and settings with reset confirming, at 1440 and 390.
- BR2: at 390, no horizontal overflow and menu links/buttons at least 44px tall.
- BR3: save all eight PNGs under `verify/hub-settings/`: edition, menu, archive and
  settings, each with `-1440.png` and `-390.png` suffixes.

The builder must verify actual browser click wiring, row removal, router refresh,
keyboard/pointer behavior and layout. Static SSR plus plain-function tests do not
execute hydrated React event handlers. The named mutation checks belong to the
implemented final head; this tests-only baseline has no implementation to mutate.

## Decisions and limits

- The amendment resolves the original 405 conflict and the VD6 non-object JSON
  error-code conflict. The only edits in taste-votes-route are V13/R6 list entries,
  titles and Allow expectations; its now-unused DELETE import stays untouched
  under the explicit "nothing else" instruction.
- ST4 follows the existing summary's latest-story-wins deduplication, including
  total and section counts. The test uses 24 distinct stories, a superseded vote
  and one outside the window, so neither an early limit(20) nor counting raw rows
  can accidentally pass. The recent id belongs to the winning vote.
- No rounding tolerance is added to the 30-day window. Tests pin Date at
  2026-11-28T18:00:00Z and expect the exact UTC cutoff 2026-10-29T18:00:00.000Z.
- Filter scope applies to archive rail cells; Latest still names the newest edition
  overall. No unpublished dates are manufactured.
- A pending newest-evening cell with no nextEditionAt has no arrival text. Older
  missing slots, and the missing morning before a newest evening, use No edition text.
- The spec does not fix the sign-out error log code. SO5 permits no log or one fixed
  lowercase code per log entry, and forbids request/identity/error text.

## Verified red baseline

Against production code at 67e1c9d:

- `npm run test`: 51 test files, 446 tests; 395 pass and 51 fail. All 51 requested
  acceptance IDs execute in 52 cases (EP1 has both helper/pager and page checks).
  AR1, AR6 and EP5 pass; the other 48 IDs are red, accounting for 49 failing cases.
  The remaining two failures are the amended V13/R6 Allow expectations.
- There are no suite-load, test syntax or unexpected legacy failures. New routes,
  parser and hub modules are absent; DELETE still returns its old 405 stub; home,
  masthead, edition navigation and archive still lack the new behavior.
- `npm run lint`: exit 0, one unused DELETE import warning in the amended votes
  suite. No lint errors. That import is outside the two permitted test-body edits.
- `npm run typecheck`: exit 2, only TS2307 missing-module imports for
  `src/app/auth/signout/route.ts`, `src/app/settings/page.tsx`, the six component
  modules in the hub table, `src/lib/hub/account.ts`, `src/lib/hub/editions.ts`,
  `src/lib/hub/settings-data.ts` and `src/lib/taste/vote-delete-input.ts`.
- `git diff --check`: passes. No production files or locked spec bytes changed by
  this handoff. BR1-BR3 and final-head mutation checks remain builder-owned.
