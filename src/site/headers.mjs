// Engrami hub's own HTTP headers, added by next.config.mjs after the kit's (checked by
// src/core/http/site-headers.mjs). Next.js keeps the configured header over the one a route sets,
// and the last configured one over the earlier ones: these rules replace the kit's baseline policy
// on the two paths where the hub serves what authors wrote. tests/site-headers-hub.test.ts checks
// the result.

/**
 * A card preview (/preview/…, src/modules/decks/adapters/http/preview-route.ts): its own document,
 * in a sandbox without allow-same-origin (an opaque origin). Only the hub's height script runs,
 * pinned by its hash (PREVIEW_HEIGHT_SCRIPT of src/modules/decks/application/preview-height.ts;
 * tests/decks.catalogue.http.ts checks it against the script); the card's own scripts stay
 * blocked. It loads nothing but the hub's media, inline styles, no base URL, no form target. The document also
 * carries the same directives in a `<meta>` with the edition's own media path (previewMetaCSP);
 * the browser enforces both, so a preview reaches only its edition's media, as before.
 */
export const PREVIEW_SCRIPT_HASH = 'sha256-RHeJVU52G99u4RX0OIlrOfyfcypbNTjesYUO+gEHfAI='

export const PREVIEW_POLICY = [
  "default-src 'none'",
  `script-src '${PREVIEW_SCRIPT_HASH}'`,
  "img-src 'self'",
  "media-src 'self'",
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  'sandbox allow-scripts',
  "frame-ancestors 'self'",
].join('; ')

/**
 * The published decks and their media, served to the add-on (/d/…,
 * src/modules/decks/adapters/http/serve-route.ts): nothing served there may run, load or be framed,
 * whatever its type (an SVG or HTML file of a deck never runs on the hub's origin).
 */
export const DECK_FILES_POLICY = "default-src 'none'; frame-ancestors 'none'; sandbox"

/**
 * A deck's « Follow on Engrami » badge (/badge/…, src/modules/decks/adapters/http/badge-route.ts):
 * an SVG the hub draws itself, shown as an image in READMEs. Opened on its own, it may still not
 * run, load nor be framed, like a deck's files.
 */
export const BADGE_POLICY = DECK_FILES_POLICY

export const siteHeaders = [
  {
    source: '/preview/:path+',
    headers: [{ key: 'Content-Security-Policy', value: PREVIEW_POLICY }],
  },
  {
    source: '/d/:path*',
    headers: [{ key: 'Content-Security-Policy', value: DECK_FILES_POLICY }],
  },
  {
    source: '/badge/:path+',
    headers: [{ key: 'Content-Security-Policy', value: BADGE_POLICY }],
  },
]
