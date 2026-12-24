# Pictures on the edition page

Status: LOCKED (Matt, Nov 24, 2026, 5:09 PM CT) on the six picture decisions; Q1 resolved GO (Matt, 5:16 PM CT): build on the live Style B page only, no Style A in this slice.
Base: `main` @ fb00b73. Branch: `t3/pictures`.
Process: look-and-render plus a wording change for caughtUp's edition routine. No login, data-store, secret or env change, so Security is optional (not a merge gate). CI 6/6, Grok 4.7 xhigh APPROVE on the exact head, then Matt's live check and go. PR stays a draft until then.

## Standing rules (repeat in every brief)
Never print or echo .env or keys. Check identity on the server before any read or write. Build to the written acceptance tests below. No force-push, no amend, no --no-verify. No hosted Supabase migration or write. No new dependency, no new env var, no DB change. caughtUp stays read-only on X.

## Goal
Editions can already carry an optional `photo` on any story. The page only shows it on the style-B lead, and caughtUp's routine never fills it (0 stories in live editions have one). After this slice, a good picture from a cited X post appears as a large lead photo or as a small thumbnail on other stories, in the live edition look. No good picture means no slot.

## Locked decisions (Matt, 5:09 PM CT)
1. Photos come only from images attached to the X posts caughtUp already cites. No news-site og:images, no AI images.
2. The lead story gets a big photo; other stories get a small thumbnail when their post has a good picture.
3. Both styles A and B show photos. Q1 resolved: this slice implements photos on the live Style B page only; Style A is out of scope.
4. No good picture means no slot at all, never a stock image or a blank box. If an image fails to load (X removed it), hide it, with no broken image.
5. Skip screenshots of text, memes and logos. For a video, use the video's still preview frame; nothing plays.
6. Images load straight from `pbs.twimg.com` (hotlink); we keep no copies.

## What already exists (do not redo)
- Schema (`src/lib/publish/edition.schema.json`, same shape as `/workspace/x-edition/edition.schema.json`): optional `photo` on every story, required `url` / `caption` / `sourceUrl` when present. `url` must match `^https://pbs\.twimg\.com/`. `sourceUrl` is an x.com or twitter.com status URL.
- Publish hardening (`src/lib/publish/validate.ts` `isAllowedPhotoUrl`): max 500 chars, exact host `pbs.twimg.com`, https only, no userinfo or port, no backslash (raw or decoded), no `.` / `..` path segments (raw or percent-decoded), invalid percent-encoding fails closed. Keep this. Do not loosen it.
- CSP `img-src 'self' data: https://pbs.twimg.com` (`src/lib/csp.ts`) and site-wide `Referrer-Policy: no-referrer`. Do not change CSP, middleware, or `next.config.ts`.
- `LeadPhoto` already renders a plain `<img>` (not `next/image`) with `referrerPolicy="no-referrer"`, caption linked to `sourceUrl` when both exist, and no slot when `photo` is missing.
- `toEditionView` drops every photo except the front lead (`photo: isLead ? toPhoto(value.photo) : null`). That is the main render bug this slice fixes.
- The live page always renders style B and never exposes the stored `style` (`Edition.tsx`, `edition-view.ts`). That was locked the morning of Nov 24 ("Just build style B everywhere").

## Q1 (resolved, Matt 5:16 PM CT)
Decision 3 said both A and B show photos. The live page always renders style B (locked the morning of Nov 24). Matt's go: build pictures on the Style B page only. Do not restore Style A in this slice. If A is restored later, it follows the same rules (lead big, others thumb, no slot when missing, hide on error). Screenshots are of the live B look at 1440 and 390 only.

## Schema
No new fields, no `schemaVersion` bump, no width/height, no `alt` field. `photo` stays optional on every story. When present it is still `{ url, caption, sourceUrl }` with the same caps and patterns.

Two code changes around the existing shape:
1. Move `isAllowedPhotoUrl` (and the helpers only it needs) to `src/lib/photo-url.ts`. `validate.ts` and `edition-view.ts` both import it, so the read path uses the same hardening as publish. Behavior of the helper stays identical; existing `tests/publish-validate.test.ts` vectors must keep passing.
2. New extra rule in `validate.ts`: when a story has `photo`, `photo.sourceUrl` must refer to one of that story's `sources[].href` values, treating `x.com` and `twitter.com` as the same host and comparing handle and status id case-insensitively. This is the server check for decision 1. Fixed message, e.g. "must match one of the story's source URLs". Path `/sections/i/stories/j/photo/sourceUrl`. The view still does not throw: a stored photo whose `sourceUrl` is bad is shown unlinked (today's rule), as long as `url` passes `isAllowedPhotoUrl`.

Do not rewrite or normalize `photo.url` (no `name=` swap, no proxy). Render the published URL.

## Rendering (live style B)

### Shared
- Plain `<img>`, not `next/image`. Keep the existing eslint disable. No `dangerouslySetInnerHTML`.
- Every edition `<img>` has `referrerPolicy="no-referrer"`. Lead: `loading="eager"`. Every other photo: `loading="lazy"`.
- Alt: `photo.caption` when it is a non-empty string; otherwise the story headline. Never `alt=""`.
- Caption is visible only on the lead. If caption is missing, omit `<figcaption>` (and so omit the source link). Thumbnails use the caption only as alt.
- No photo in the view: render no `<img>`, no `<figure>`, no reserved box, no stock art, no "photo" placeholder.
- "Inside this edition" stays text-only.
- Do not mark `StoryCard` or `Edition` as client components. Extract a small `"use client"` child, `src/components/edition/EditionPhoto.tsx`, used by `LeadPhoto` (figure + caption + image) and by `StoryCard` (image only). `FrontPage` can stay as it is: lead photo above the lead card, side stories through `StoryCard`.

### Hide on error, CSP, no inline handlers
- `EditionPhoto` uses React's `onError` to unmount the whole figure (lead: image + caption; thumb: the image wrapper). After a failure nothing remains: no broken-image icon, no beige empty box, no leftover margin from an empty `<figure>`.
- React `onError` is a delegated listener, not an HTML `onerror="..."` attribute. The SSR markup must not contain `onerror=`, `onclick=`, or any other inline handler. Do not add a `<script>` to the edition page. Do not change `script-src` (nonce + `'strict-dynamic'` stays). TasteTaps already proves a client child in this folder is compatible with the page CSP; this component does not fetch and does not need a nonce of its own.
- First paint is the server-rendered image (good for the lead LCP). Hide runs after hydration when the image errors. If JS never hydrates, a broken image may remain; that edge is accepted, not worked around with inline script.

### Layout and shift
- Lead: keep `.ed-photo` above the lead card, full width of the main column (~760px). CSS `aspect-ratio: 3 / 2`, `width: 100%`, `object-fit: cover`, `max-height: 520px`. The existing `--ed-photo-bg` fill may show only while the image is loading; it must not remain after an error, and it must not appear when there is no photo.
- Thumbnails: inside the article, above the kicker/headline, full width of that card. `.ed-thumb` / `.ed-thumb-img`, `aspect-ratio: 16 / 9`, `object-fit: cover`, `max-height: 180px` on side cards and `160px` in the section grid.
- The reserved aspect-ratio is what prevents layout shift on a successful or slow load. Collapse on error is required (decision 4), not a shift to prevent.
- Phone (`max-width: 640px`): single column as today; lead and thumbs go full content width; slightly tighter max-heights are fine; no horizontal scroll at 390 (`scrollWidth <= 390`).

## File lane (only these)
- `specs/pictures.md` (this file)
- `src/lib/photo-url.ts` (new; shared `isAllowedPhotoUrl`)
- `src/lib/publish/validate.ts` (import the helper; sourceUrl-in-sources rule)
- `src/lib/edition-view.ts` (pass `toPhoto` through for every story, not only the lead; `toPhoto` uses `isAllowedPhotoUrl`)
- `src/components/edition/EditionPhoto.tsx` (new, `"use client"`)
- `src/components/edition/LeadPhoto.tsx`
- `src/components/edition/StoryCard.tsx`
- `src/app/edition.css`
- `tests/edition-view.test.ts`
- `tests/edition-page.test.ts`
- `tests/edition-photo.test.ts` (new; SSR attributes and no inline handlers)
- `tests/publish-validate.test.ts` (sourceUrl membership only; existing URL vectors stay)
- `tests/fixtures/edition-b.json` (add a valid photo to one front side story and one grid story; leave at least one story with no photo)
- `scripts/render-edition-fixture.mjs` and `scripts/render-edition-fixture.entry.tsx` (thumbs, 404 hide, layout-shift assert, new screenshots)
- `verify/pictures/*.png` (new; do not overwrite `verify/slice-3/`)

Out of lane: `middleware.ts`, `next.config.ts`, `src/lib/csp.ts`, `src/lib/security-headers.ts`, `src/lib/auth/**`, `src/lib/supabase/**`, `src/app/api/**`, `supabase/**`, package files, CI, layout, sign-in, archive, TasteTaps behavior.

## Acceptance tests

Unit (CI, vitest, `renderToStaticMarkup` as today; environment stays `node`; no new test dependency):

1. `toEditionView` exposes a valid photo on the lead and on non-lead stories. The existing test "exposes the lead photo only on the lead story" is updated, not deleted: lead photo still present; a fixture non-lead photo is now present too.
2. Hostile `photo.url` values never reach the view, on lead or non-lead. Cover the publish AT-8 / M32 / S1 set (or import the same list): wrong host or prefix (`https://pbs.twimg.com.evil.com/...`, `http://`, `//`, userinfo, port, subdomains), `../` and encoded dot segments, backslash and `%5C`, newlines, empty path, overlong URL, invalid percent-encoding. `renderEdition` HTML contains none of those strings in an `<img src>`.
3. Bad `sourceUrl` or non-string `caption` still keeps a valid url and unlinks / drops the caption (existing case). A photo that is not an object is dropped.
4. Lead markup: one large `.ed-photo-img` with the payload url, `referrerPolicy="no-referrer"` (React may render `referrerpolicy`), `loading="eager"`, `alt` equal to the caption, and a caption link to `sourceUrl` with `target="_blank" rel="noopener noreferrer"`.
5. A side story and a grid story with photos each render a `.ed-thumb-img` with `loading="lazy"`, `referrerPolicy="no-referrer"`, and `alt` equal to the caption. No `<figcaption>` on thumbs. Stories without `photo` have no `<img>` and no `.ed-photo` / `.ed-thumb`.
6. An edition with every `photo` removed renders no `<img>` and no `.ed-photo` / `.ed-thumb`. Update the current brittle `not.toMatch(/photo/i)` assertion; it must not fail on unrelated copy, and it must still fail if a placeholder slot is left.
7. Missing caption on a otherwise-valid photo: the `<img>` renders, there is no `<figcaption>`, `alt` is the story headline.
8. Publish: every existing photo-url test still passes. New cases: `sourceUrl` that is a well-formed status URL but not one of the story's sources is rejected at `/sections/0/stories/0/photo/sourceUrl`; a `twitter.com` source href and an `x.com` `sourceUrl` for the same handle and status id are accepted.
9. SSR HTML of `EditionPhoto` / `LeadPhoto` / `StoryCard` contains no `onerror=`, `onclick=`, or other inline handler, and no `dangerouslySetInnerHTML`.

Browser (dev-only Playwright harness, already used, not a repo dependency; intercept `https://pbs.twimg.com/**` locally so nothing is fetched from X; hydrate the real `EditionPhoto` client component — static markup alone cannot fire `onError`):

10. A valid-shaped `pbs.twimg.com` URL that the harness answers with 404: after load + error, that story has no `<img>`, no `.ed-photo` / `.ed-thumb`, and no broken-image remnant. A neighboring story whose image is fulfilled with 200 still shows its photo.
11. Before a delayed 200 response arrives, the lead (and a thumb) box already has a non-zero height from `aspect-ratio`. After the image loads, the height is stable (no headline jump; allow a 2px tolerance). At 390, `document.documentElement.scrollWidth <= 390`.
12. Screenshots, full page, in `verify/pictures/`: `pictures-1440.png` and `pictures-390.png` of the fixture with lead + thumbs. No Style A screenshots in this slice (Q1). The existing `verify/slice-3/` files are left alone.

Gate:

13. The full existing unit suite plus these tests pass. lint, typecheck, unit and build are green in CI (6/6) on the exact head. One Grok 4.7 xhigh review names that SHA and says APPROVE. Package files unchanged. Matt looks at the live site after merge (preview still cannot sign him in the same way as before; the real check is live).

## Instructions for caughtUp's edition routine

Plain wording to relay. This is a routine change, not a repo file. It starts with the next edition after the page ships; do not backfill old editions.

When you write each story:

1. Only consider pictures attached to the X posts you already cited in that story's `sources` (the posts at `sources[].href`). Do not use a picture from any other post, a news-site preview image (og:image), a search, or an image you generated.
2. Use the media URL already on the post data. For a still photo, use the X media image URL on `pbs.twimg.com` (typically `https://pbs.twimg.com/media/...` with `format=jpg` and `name=large` or similar). For a video or animated GIF, use the still preview-frame URL on `pbs.twimg.com` (paths such as `ext_tw_video_thumb`, `tweet_video_thumb`, or `amplify_video_thumb`). Never attach a video file, a player, or an `.mp4` / `.m3u8` URL. The site will not play anything.
3. Skip the picture if it is a screenshot of text, a meme, or a logo. If more than one good picture remains, pick the one that best shows what the story is about (a real scene, person, or event). If none are good, omit `photo` entirely.
4. Before setting `photo.url`, confirm it is an `https://pbs.twimg.com/` URL on that exact host (https only, no other domain, no rewritten or proxied copy). If it is not, omit the photo.
5. If you include a photo, set all three fields: `url` (that `pbs.twimg.com` URL, unchanged), `caption` (a short factual line, at most 200 characters, describing the picture), and `sourceUrl` (the `https://x.com/<handle>/status/<id>` URL of the cited post the picture came from). `sourceUrl` must be one of the story's `sources[].href` values.
6. Do not download, store, or rehost the image. The site loads it from `pbs.twimg.com`.
7. A story with no good picture has no `photo` field at all. Never invent a URL, never use a stock image, never send an empty `photo` object.

The lead story and every other story follow the same picking rules. The site, not the routine, chooses large vs thumbnail from position on the page.

## Security and size
This slice does not touch login, session cookies, RLS, hosted data, secrets, or env. Photos already travel in the edition JSON; the browser already may load `pbs.twimg.com`. Security review of the URL-hardening share and the hide-on-error client component is welcome but optional, and is not a merge gate.

Size: small. About a day including tests and screenshots. Roughly the files in the lane above; no migration, no new dependency, no CSP or auth change. The routine wording is a separate, short relay after the page ships.

## Out of scope
- Restoring Style A (resolved Q1: not in this slice).
- Backfilling `photo` on already published editions.
- Storing or proxying images, `next/image`, or `next.config` `remotePatterns`.
- Playing video, or showing more than one photo per story.
- Changing CSP, middleware, auth, or the publish token.
