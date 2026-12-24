# Card preview that reads well — design

Short design (small change). Status: approved by the owner on 2026-12-24.

## Intent

The deck page's preview shows cards badly: answers cut off, broken images, empty areas, and white
cards that clash with the dark theme. Make it read well without weakening its isolation.

## What is wrong today (checked on engrami.app, 2026-12-24)

- The frame has a fixed height (`h-96`, 384 px): a back whose answer sits lower (French geography:
  the city name at ~690 px) shows only the question, so front and back look the same.
- Images hosted outside the hub (art history: `nayanchauveau.github.io/...`) are blocked by the
  preview's CSP (`img-src` = the edition's media only) and show as broken images.
- Content drawn by a card script (French geography's map) stays empty: the CSP allows no script.
- The white card document sits in a frame that does not match the dark theme.

## Decisions (owner, 2026-12-24)

- **No card script and no external image in the preview, ever.** Allowing them would let a deck
  author track the deck page's visitors (IP, fingerprint) and run code in their browser; the
  preview stays as isolated as today (opaque sandbox, `default-src 'none'`, no network).
- External images get a clean placeholder instead of a broken image.

## Goals

- **Height fits the content.** The hub adds one script of its own to each preview document; it
  measures the document and posts its height to the page. The CSP allows that script only, by its
  hash (`script-src 'sha256-…'`): card scripts stay blocked. The page accepts a message only from
  the matching frame (`event.source`), clamps the height (min 160 px, max 1200 px **(my call)**),
  and keeps the fixed height when no message comes.
- **External image placeholder.** When building the preview document, an `<img>` whose source is
  not one of the edition's media becomes a placeholder box keeping the image's alt text, with
  « Image externe, visible dans Anki » / « External image, shown in Anki ». Same for `<audio>` /
  `<video>` sources outside the media.
- **Script notice.** When the card's template or fields contain a `<script>`, the preview shows a
  short line under the frame: « Cette carte utilise un script : elle s'affiche entièrement dans
  Anki. » / « This card uses a script: it shows fully in Anki. »
- **Dark theme.** The frame keeps the card's own white page (decks assume it) inside a frame and
  border that match the dark theme, as the rest of the deck page's cards.

## Non-goals

- Running card scripts in the preview, or proxying external images through the hub.
- Changing the privacy policy (nothing leaves the hub).

## Approaches

- **Chosen:** hub-owned height script pinned by hash + server-side placeholders.
- Allowing card scripts and external images (optionally behind a click): rejected by the owner,
  as it opens visitor tracking.
- Letting the frame size itself with same-origin access: rejected, it would expose the site.

## Tests

Unit: the preview document builder replaces external images/media with the placeholder and keeps
the edition's media; detects scripts; injects the height script and the matching CSP hash.
HTTP: the preview route's CSP has the hash and no `'unsafe-inline'` for scripts. UI: the carousel
resizes on a valid message, ignores messages from other sources and out-of-range heights, shows
the script notice. E2E: on the seeded deck, the back shows its answer without cutting.
