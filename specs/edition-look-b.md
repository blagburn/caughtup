# Edition look: Gazette theme (legacy “style B”)

Status: locked (Nov 24, 2026). Superseded for OSS by the pluggable theme registry (`src/lib/edition-themes/`): **Gazette** keeps this headline-first editorial layout.

## Scope

Render validated edition JSON (sections, stories, sources, photos, taste taps) in the Gazette look unless the reader chooses another theme in `/settings`.

## Layout (Gazette)

- Masthead with date, slot, next edition time
- Front page: lead story + side stories + Inside this edition
- Section blocks with multi-column grids on wide viewports
- Caught-up footer

## Acceptance

1. Every edition renders with consistent Gazette markup when `style_mode` resolves to `gazette` (including legacy stored aliases / `b`).
2. Photos: lead large, other stories thumb, omit slot when missing.
3. Mobile single-column behavior per `edition.css` and `edition-themes.css`.