# Contributing

Thanks for your interest in caughtUp.

## Before you open a PR

1. Read the relevant spec in [`specs/`](specs/) for the area you are changing.
2. Run the full check script:

   ```bash
   npm run lint
   npm run typecheck
   npm run test
   npm run check:x
   npm run build
   ```

3. Use the [pull request template](.github/pull_request_template.md).

## How to add a newspaper theme

Edition layout is shared in `src/app/edition.css`. Theme-specific overrides live in `src/app/edition-themes.css` under selectors like `.ed[data-edition-theme="your-id"]`.

1. **Register the theme** in `src/lib/edition-themes/types.ts` (`EDITION_THEME_IDS`) and `src/lib/edition-themes/registry.ts` (`THEME_META` labels/descriptions).
2. **Add `style_mode` values** accepted by `isStyleMode()` and the `reader_config_style_mode` check in a **new** Supabase migration (do not edit old migrations).
3. **Style it** in `edition-themes.css` without breaking the shared markup in `src/components/edition/*`.
4. **Wire settings** — add a card in `THEME_OPTIONS` inside `src/components/hub/ReaderConfigEditor.tsx`.
5. **Test** — extend `tests/edition-themes.test.ts` and, if behavior is user-visible, `tests/edition-page.test.ts` for `data-edition-theme`.

Legacy `style_mode` values (`original`, `a`, `b`, and pre-migration DB aliases) should keep mapping through `normalizeStyleModeToTheme()` so existing rows still render.

## Database changes

- Add **new** migrations under `supabase/migrations/`; do not rewrite migrations that may already be applied in production.
- Keep pgTAP tests in `supabase/tests/` aligned with RLS behavior.

## Hygiene

- Do not commit secrets, `.env.local`, or production URLs.
- Do not use personal emails, project refs, or third-party trademark names (e.g. former internal theme codenames) in `src/`, `tests/`, `specs/`, or `scripts/`.
- Use placeholders such as `owner@example.com`, `https://your-app.example.com`, and `example.supabase.co` in docs and fixtures.

## Code of conduct

Be respectful and constructive in issues and reviews.