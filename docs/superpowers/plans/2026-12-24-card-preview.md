# Card preview that reads well — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The deck page's card preview fits its height to the card, shows a placeholder instead of a broken external image or media, says when a card relies on a script, and sits in a frame that suits the dark theme. Its isolation does not change: no card script runs, nothing outside the edition's media loads.

**Architecture:** The preview document (`application/preview.ts`, `cardDocument`) gets one hub-owned script in its `<head>`. The script posts the document's height to the page. The preview CSP (header and `<meta>`) allows that script only, by its SHA-256 hash. The hash is computed once, in `composition.ts`, from the exact script text, and injected through `CatalogueDeps`. `cardDocument` replaces external `<img>`/`<audio>`/`<video>`/`<source>` with placeholders written in the visitor's locale, which the page passes as `?locale=` on the preview URL. The deck page reads the stored preview to flag notes whose card holds a `<script>`. `PreviewCarousel` listens for height messages from its own frames only, clamps them, and shows the script notice.

**Tech Stack:** Next.js route handler, React client component, TypeScript strict, `node:test` + Testing Library/jsdom, Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-24-card-preview-design.md`

## Global Constraints

- No commit and no push without the owner's explicit yes, given for that action (AGENTS.md). The controller asks and commits. A task's last step hands over; it never runs `git commit`.
- While working, run `pnpm test:unit` and the groups a task names. The full `pnpm test` runs once, at the end (Task 5).
- `tests/no-manon-data.test.ts`: name no other real site in code, tests or fixtures. External URLs in tests use `elsewhere.test` / `cdn.test`.
- The preview CSP never gets `'unsafe-inline'` or `'unsafe-eval'` in `script-src`, `'unsafe-hashes'`, `'strict-dynamic'`, or any origin besides the edition's media base. `script-src` holds exactly one hash token.
- The iframe keeps `sandbox="allow-scripts"`, never `allow-same-origin`. The route keeps `sandbox allow-scripts` in its header.
- No card script and no external image or media load in the preview, ever (owner's decision). External ones are replaced by placeholders. CSS `url()` outside the media stays `url("")` or blocked, with no placeholder.
- Copy, exact (typographic apostrophe, as in `catalogue-messages.ts`):
  - FR image placeholder « Image externe, visible dans Anki », EN "External image, shown in Anki"
  - FR script notice « Cette carte utilise un script : elle s’affiche entièrement dans Anki. », EN "This card uses a script: it shows fully in Anki."
  - Audio and video placeholders (plan's call; the spec fixes only the image copy): FR « Son externe, disponible dans Anki » / « Vidéo externe, visible dans Anki », EN "External sound, played in Anki" / "External video, shown in Anki"
- Height clamp: min 160 px, max 1200 px. Fallback when no message arrives: the current fixed `h-96` (384 px).
- Message shape: `{ type: 'engrami-preview-height', height: number }`.
- Layers (`tests/architecture.test.ts`): domain and application import no package (so no `node:crypto`), use no `process`, `fetch`, `Request` or `Response`. Markup and `style="` are allowed in `application/preview.ts` only, and the placeholder markup stays in that file. The colour rule (`tests/theme-contrast.test.ts`) scans `src/styles`, `src/site`, `src/core/ui`, `src/app/(frontend)` and `src/modules/*/ui`. It does **not** scan `application/preview.ts`, so the placeholder's inline colours are allowed there: they style the card's own white page, not a site page.

## Review Focus

1. **Card CSS that ties height to the viewport** (`html, body { height: 100% }`, `min-height: 100vh`). The frame must settle: it keeps its height, or grows once to the 1200 px cap and stops, with no oscillation. Pinned in Task 1: the script posts only when its measured height changes. Pinned in Task 4: the page clamps at 1200.
2. **Card HTML that clobbers DOM names** (`<img name="documentElement">`, `<form name="body">`, `id="parent"`). The script still measures and posts, because it captures `document.documentElement`, `window.parent`, `window.addEventListener` and `ResizeObserver` while running in `<head>`, before any card markup is parsed. Pinned in Task 1 by an order assertion: the script comes before `<style>` and `<body`, and it reads those names once.
3. **Odd tag spellings and look-alike media URLs**: `<IMG SRC=…>`, unquoted values, `alt="a > b"`, `<img/>`, `…/media-evil/x.png`, `…/media/../x.png`. Each gets the right keep-or-placeholder decision. Pinned in Task 2.
4. **Forged or stale height messages**: from `window` itself, from another frame, from the previous note's frame after switching notes, with `height: '900'`, `NaN`, `Infinity`, `0` or a negative number. All are ignored, and the new note's frames start at the fallback height. Pinned in Task 4.
5. **Preview URL without `?locale=` or with an unknown one** (`?locale=de`, an old cached link). The document is still served (200) in French with the same CSP. Pinned in Task 2 (HTTP).

---

### Task 1: Hub height script, pinned by its CSP hash

**Files:**
- Create: `src/modules/decks/application/preview-height.ts`
- Modify: `src/modules/decks/application/preview.ts` (`directives`, `previewCSP`, `previewMetaCSP`, `cardDocument`)
- Modify: `src/modules/decks/application/catalogue.ts` (`CatalogueDeps`, `previewCard`)
- Modify: `src/modules/decks/composition.ts` (hash constant, `catalogueDeps`)
- Modify: `src/modules/decks/adapters/http/preview-route.ts` (doc comment only: the hub's script runs, card scripts do not)
- Test: `tests/decks.preview.test.ts`, `tests/decks.catalogue.http.ts`

**Interfaces:**
- Produces, in `preview-height.ts`:
  - `PREVIEW_HEIGHT_MESSAGE = 'engrami-preview-height'`
  - `PREVIEW_HEIGHT_SCRIPT: string` (the exact text between `<script>` and `</script>`)
- Produces, in `preview.ts`:
  - `previewCSP(mediaBase: string, scriptHash: string): string`
  - `previewMetaCSP(mediaBase: string, scriptHash: string): string`
  - `cardDocument(notetype, html, media, options: { mediaBase: string; lang?: string | undefined; title: string; scriptHash: string })`. Task 2 adds `labels`.
- Produces, in `catalogue.ts`: `CatalogueDeps.previewScriptHash: string`, the CSP source without quotes, e.g. `sha256-AbC…=`.
- Produces, in `composition.ts`: `export const PREVIEW_SCRIPT_HASH = \`sha256-${createHash('sha256').update(PREVIEW_HEIGHT_SCRIPT, 'utf8').digest('base64')}\``, computed once at module load and passed as `previewScriptHash`.

**The script.** The text is fixed by the plan because its hash is the security boundary. Store it exactly as below (a template literal, no interpolation). It must not contain `</script`, `<!--` or a backtick:

```js
(function () {
  var root = document.documentElement
  var target = window.parent
  var last = -1
  function post() {
    var height = Math.ceil(root.getBoundingClientRect().height)
    if (height === last) return
    last = height
    target.postMessage({ type: 'engrami-preview-height', height: height }, '*')
  }
  window.addEventListener('load', post)
  if (typeof ResizeObserver === 'function') new ResizeObserver(post).observe(root)
})()
```

Why it is built this way:
- **Measure.** It uses the `<html>` box height, not `scrollHeight`. `documentElement.scrollHeight` is never smaller than the frame's viewport, so a short card could never shrink the frame. With `height: auto`, the root's box is the content plus the body's margins.
- **When.** `ResizeObserver` fires after the first layout and on every size change: images loading and late layout. `load` is a fallback for browsers without `ResizeObserver`. There are no fonts to wait for, because `default-src 'none'` blocks every font load.
- **Target `'*'`.** The opaque-origin document cannot name the page's origin. The height is not a secret.
- **Read once, early.** Everything is read in `<head>`, before card markup exists (Review Focus 2).

Document order in `cardDocument`: CSP `<meta>` (first, as today), charset, viewport, robots, `<title>`, then `<script>${PREVIEW_HEIGHT_SCRIPT}</script>`, then `<style>`.

`directives(mediaBase, scriptHash)` inserts `script-src 'sha256-…'` right after `default-src 'none'`. The `<meta>` must carry it too, otherwise the meta's own `default-src 'none'` blocks the hub script. The CSP is set by the route alone: `next.config.mjs` skips `/preview/` (`/:path((?!preview/).*)`), and `src/proxy.ts` does not match it.

- [ ] **Step 1: Write the failing tests** in `tests/decks.preview.test.ts`. Add a helper `const HASH = \`sha256-${createHash('sha256').update(PREVIEW_HEIGHT_SCRIPT, 'utf8').digest('base64')}\`` and use it in `fakeStore`'s deps (`previewScriptHash: HASH`).
  - `previewCSP: the brief policy tightened, the hub's script only, sandboxed without allow-same-origin` replaces the existing test:
    ```ts
    assert.equal(previewCSP(MEDIA_BASE, HASH),
      `default-src 'none'; script-src '${HASH}'; img-src ${MEDIA_BASE}; media-src ${MEDIA_BASE}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors 'self'`)
    assert.equal(previewMetaCSP(MEDIA_BASE, HASH),
      `default-src 'none'; script-src '${HASH}'; img-src ${MEDIA_BASE}; media-src ${MEDIA_BASE}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`)
    const scripts = /script-src ([^;]*)/.exec(previewCSP(MEDIA_BASE, HASH))?.[1]
    assert.equal(scripts, `'${HASH}'`) // one token: no 'unsafe-inline', no origin
    ```
  - `cardDocument: the hub's height script alone in the head, before the card's CSS and markup, pinned by its hash`. Build a document whose html is `<form name="body"></form><script>alert(1)</script>`. Then:
    - `doc.indexOf(\`<script>${PREVIEW_HEIGHT_SCRIPT}</script>\`)` is greater than the index of `<title>` and smaller than the indexes of `<style>` and `<body`.
    - The sha256 (base64) of the first script's text equals the hash in the `<meta>` content.
    - The card's own `<script>alert(1)</script>` is still in the body, and its hash differs from `HASH`.
  - Update the existing `cardDocument` tests to pass `scriptHash: HASH` and expect `previewMetaCSP(MEDIA_BASE, HASH)`.
  - `height script: posts { type, height } to the parent once per height`. Run `PREVIEW_HEIGHT_SCRIPT` with `node:vm` in a context like `{ document: { documentElement: { getBoundingClientRect: () => ({ height }) } }, window: { parent: { postMessage: (m, o) => posted.push([m, o]) }, addEventListener: (t, f) => listeners.push([t, f]) }, ResizeObserver: class { constructor(cb) { observers.push(cb) } observe() {} } }`. Set `height = 320.2`, then call the observer callback: `posted` deep-equals `[[{ type: 'engrami-preview-height', height: 321 }, '*']]`. Call it again with the same height: still one message. Set `height = 700` and fire the `load` listener: a second message with `700`. Also assert `listeners[0][0] === 'load'`.
  - `preview card: …` (existing test): `card.csp` equals `previewCSP(MEDIA_BASE, HASH)`, and the sha256 of the first `<script>` text in `card.html` equals the hash in `card.csp`.
  - In `tests/decks.catalogue.http.ts`, in the preview-document block, compute `HASH` the same way from `PREVIEW_HEIGHT_SCRIPT`. Then:
    - The header equals `previewCSP(mediaBase, HASH)`.
    - Pin the literal string with the `script-src '${HASH}'` directive.
    - Extract every `<script>…</script>` of `answer.text`. The first one's sha256 equals the header's token. The seed card's script (`CARD_SCRIPT_MARKER`) has a different hash, absent from the header.
    - The header has no `'unsafe-inline'` in `script-src`.

- [ ] **Step 2: Run the tests to check they fail**
  Run: `node --import tsx --test tests/decks.preview.test.ts`
  Expected: FAIL (`PREVIEW_HEIGHT_SCRIPT` is not exported, and the CSP strings differ)

- [ ] **Step 3: Implement**
  - Create `preview-height.ts` with the two constants (the script exactly as above).
  - Thread `scriptHash` through `directives`, `previewCSP`, `previewMetaCSP` and `cardDocument`.
  - Add `previewScriptHash` to `CatalogueDeps`. `previewCard` passes `deps.previewScriptHash` to both `cardDocument` and `previewCSP`.
  - In `composition.ts`, add `PREVIEW_SCRIPT_HASH` (`createHash` is already imported) and set it in `catalogueDeps`.
  - Update the doc comments of `preview.ts` and `preview-route.ts`: only the hub's script runs.

- [ ] **Step 4: Run the tests to check they pass**
  Run: `pnpm test:unit`
  Expected: PASS, including `tests/architecture.test.ts` (no package import in application)
  Run: `pnpm test --group=web`
  Expected: PASS (`decks.catalogue.http.ts` preview block)

- [ ] **Step 5: Hand over to the controller for the commit** (needs the owner's yes). Suggested message: `feat(decks): preview documents post their height through a hash-pinned hub script`

---

### Task 2: Placeholders for external images and media, in the visitor's locale

**Files:**
- Modify: `src/modules/decks/application/preview.ts` (add `PreviewLabels`, `placeholdExternalMedia`; `cardDocument` gets `labels`)
- Modify: `src/modules/decks/domain/serving.ts` (`previewPath` gets `locale`)
- Modify: `src/modules/decks/application/catalogue.ts` (`deckPage` builds preview paths with `input.locale`; `previewCard` input gets `labels`)
- Modify: `src/modules/decks/adapters/http/preview-route.ts` (reads `?locale=`, builds the labels)
- Modify: `src/modules/decks/catalogue-messages.ts` (`deck.externalMedia` FR/EN)
- Modify: `tests/support/catalogue-seed.ts` (the cloze note's `Extra`)
- Test: `tests/decks.preview.test.ts`, `tests/decks.page.ui.test.tsx`, `tests/decks.catalogue.http.ts`, `tests/e2e/decks-catalogue.spec.ts` (selectors only)

**Interfaces:**
- Consumes: `cardDocument` options from Task 1.
- Produces:
  - `export interface PreviewLabels { lang: string; image: string; audio: string; video: string }`
  - `placeholdExternalMedia(html: string, mediaBase: string, labels: PreviewLabels): string`
  - `cardDocument` options add `labels: PreviewLabels`. It applies `placeholdExternalMedia` to `html` before writing the body.
  - `previewCard` input adds `labels: PreviewLabels`.
  - `previewPath(handle, deckId, edition, index, side, locale: string): string` returns `…/<side>?locale=<encodeURIComponent(locale)>`.
  - `catalogueMessages[locale].deck.externalMedia: { image: string; audio: string; video: string }`, with the copy in Global Constraints.

**What counts as internal.** A URL is internal when `new URL(value)` parses it with no base, its `href` starts with `mediaBase`, and the rest of the href up to any `?` or `#` holds no `/`. This matches the URLs that `rewriteMedia` produces. It rejects relative paths (`img/x.png`, `../x.png`), root paths (`/x.png`), protocol-relative URLs (`//cdn.test/x.png`), `data:`, other origins, `…/media-evil/x.png` and `…/media/../x.png`, because `URL` normalises the dots. Values are HTML-unescaped with `unescapeHtml` before parsing. An empty `src=""` is a missing file of the edition (`media(name)` gave `''`). It is left as it is today: the "external" copy would be wrong for it.

**Rules of `placeholdExternalMedia`.** The scan finds the opening tags `img`, `audio`, `video` and `source`, case-insensitively, followed by whitespace, `/` or `>`. A tag ends at the first `>` outside a quoted attribute value. If no tag end lies ahead, scanning stops and the rest is left as is: no later tag can close either. The scan must stay linear. For `audio`/`video`, the element's end is its first matching `</audio` / `</video`, found case-insensitively. Remember the next closing position per kind, and once none lies ahead, never search again.
- `<img>`: always drop `srcset` and `sizes`. Publishing never lists names found only in `srcset` (`mediaReferences` reads `src`), so they would never be media of the edition. If `src` is internal, empty or absent, and there is no `srcset`, keep the tag. Otherwise (`src` external, or only a `srcset`), replace the tag with the image placeholder.
- `<audio>`/`<video>`: drop an external `poster`. Within the element, remove each `<source>` whose `src` is not internal. If the element still has an internal source (its own `src` or a kept `<source>`), keep it. Otherwise, replace the whole element, opening tag to closing tag (or the opening tag alone when it has no closing tag), with the audio or video placeholder.
- `<source>` outside audio or video (in `<picture>`, or stray): remove it unless its `src` is internal. A `srcset` is never internal.
- Placeholder markup, exact:
  `<span lang="${labels.lang}" data-engrami-placeholder="${kind}" style="display:inline-block;box-sizing:border-box;max-width:100%;min-width:10em;margin:2px;padding:.75em 1em;border:1px dashed #9a98b0;border-radius:6px;background:#f6f6f9;color:#4a4960;font:13px/1.4 system-ui,sans-serif;text-align:center;vertical-align:middle">${alt ? `${alt}<br>` : ''}${label}</span>`
  `alt` (images only) is the attribute value unescaped, trimmed, cut to 200 characters, then escaped with `escapeText`. `label` and `lang` are escaped as well.
  `#4a4960` on `#f6f6f9` is about 8:1. These colours style the card's own page and are out of the colour test's scope (Global Constraints).

**Locale plumbing.** The route reads `new URL(request.url).searchParams.get('locale')`. If `isLocale(value)` (`@/core/i18n/locales`), it uses that locale, otherwise `locales[0]` (`'fr'`). It builds `labels = { lang: locale, ...catalogueMessages[locale].deck.externalMedia }`. The application never imports the messages: they sit outside the hexagon. `segments()` reads the pathname only, so the query never affects the 404 rules.

**Seed.** The cloze note's `Extra` becomes `fr ? '<div style="height:600px"></div><img src="https://elsewhere.test/map.png" alt="Carte"><p id="tall-end">fin</p>' : '<div style="height:600px"></div><img src="https://elsewhere.test/map.png" alt="Map"><p id="tall-end">end</p>'`. Task 5's E2E check uses it.

- [ ] **Step 1: Write the failing tests** in `tests/decks.preview.test.ts`, with `const FR: PreviewLabels = { lang: 'fr', image: 'Image externe, visible dans Anki', audio: 'Son externe, disponible dans Anki', video: 'Vidéo externe, visible dans Anki' }` and `M = MEDIA_BASE`:
  - `placeholdExternalMedia: the edition's media are kept as they are`: for `<img src="${M}a.png" alt="a">`, `<audio controls src="${M}s.mp3"></audio>` and `<video src="${M}v.mp4"></video>`, the output equals the input. `<img src="">` and `<img alt="x">` are unchanged too.
  - `placeholdExternalMedia: an external image becomes a placeholder keeping its alt text`: `<p><img src="https://elsewhere.test/x.png" alt="Carte &amp; légende"></p>` gives `<p><span lang="fr" data-engrami-placeholder="image" style="…">Carte &amp; légende<br>Image externe, visible dans Anki</span></p>` (the exact style string above), and the output has no `elsewhere.test`.
  - `placeholdExternalMedia: relative, rooted, protocol-relative, data: and look-alike sources are external`: each of `img/x.png`, `../x.png`, `/x.png`, `//cdn.test/x.png`, `data:image/png;base64,AAAA`, `${M.replace('media/', 'media-evil/')}x.png` and `${M}../x.png` gives `data-engrami-placeholder="image"`.
  - `placeholdExternalMedia: srcset and sizes dropped; picture sources removed`:
    - `<img src="${M}a.png" srcset="https://elsewhere.test/2x.png 2x" sizes="50vw">` gives `<img src="${M}a.png">`.
    - `<img srcset="https://elsewhere.test/x.png">` gives the image placeholder.
    - `<picture><source srcset="https://elsewhere.test/x.webp"><img src="${M}a.png"></picture>` gives `<picture><img src="${M}a.png"></picture>`.
  - `placeholdExternalMedia: audio and video outside the media become placeholders`:
    - `<audio controls src="https://elsewhere.test/a.mp3"></audio>` gives exactly the audio placeholder, with no `</audio>` left.
    - `<video controls><source src="https://elsewhere.test/v.mp4"><source src="${M}v.mp4"></video>` gives `<video controls><source src="${M}v.mp4"></video>`.
    - `<video><source src="https://elsewhere.test/v.mp4">Fallback</video>` gives the video placeholder only.
    - `<video src="${M}v.mp4" poster="https://elsewhere.test/p.png"></video>` gives `<video src="${M}v.mp4"></video>`.
  - `placeholdExternalMedia: tag spellings` (Review Focus 3): `<IMG SRC=https://elsewhere.test/x.png ALT=x>`, `<img alt="a > b" src="https://elsewhere.test/x.png">` (alt shown as `a &gt; b`) and `<img src="https://elsewhere.test/x.png"/>` all give placeholders. `<imgx src="https://elsewhere.test/x.png">` is unchanged.
  - Extend `preview: adversarial inputs render in linear time`. Add the units `'<img '`, `'<img alt="'`, `'<video>'`, `'<audio src=x>'` and `'<source '`, timed through `placeholdExternalMedia(text, M, FR)`, under the same 200 ms budget.
  - `cardDocument: …`: pass `labels: FR`. A body `<img src="https://elsewhere.test/x.png">` comes out as the placeholder.
  - `tests/decks.page.ui.test.tsx`: the `found()` fixture's `preview` returns `/preview/alice/verbes/fr/${index}/${side}?locale=fr`. Update the expected `src` values the same way.
  - `tests/decks.catalogue.http.ts`:
    - The iframe regex becomes `/src="\/preview\/ivan\/verbes\/fr\/0\/(front|back)\?locale=fr"/`, and the English page expects `src="/preview/ivan/verbes/en/0/front?locale=en"`.
    - `get('/preview/ivan/verbes/fr/1/back?locale=en')` holds `data-engrami-placeholder="image"`, `Carte<br>External image, shown in Anki` and no `elsewhere.test`.
    - `…/fr/1/back` (no query) and `…/fr/1/back?locale=de` are 200 with `Image externe, visible dans Anki` and the same CSP header (Review Focus 5).
  - `tests/e2e/decks-catalogue.spec.ts`, selectors only: `iframe[src$="/fr/N/side"]` becomes `iframe[src*="/fr/N/side?"]`, and `url().endsWith('/fr/0/front')` becomes `url().includes('/fr/0/front?')`.

- [ ] **Step 2: Run the tests to check they fail**
  Run: `node --import tsx --test tests/decks.preview.test.ts tests/decks.page.ui.test.tsx`
  Expected: FAIL (`placeholdExternalMedia` is not exported, and the paths have no `?locale=`)

- [ ] **Step 3: Implement** the interfaces and rules above. Also write the seed change and the messages (FR and EN `externalMedia`).

- [ ] **Step 4: Run the tests to check they pass**
  Run: `pnpm test:unit`
  Expected: PASS (architecture: markup only in `application/preview.ts`)
  Run: `pnpm test --group=web`
  Expected: PASS

- [ ] **Step 5: Hand over to the controller for the commit.** Suggested message: `feat(decks): external images and media show a placeholder in the preview`

---

### Task 3: Script notice under a note whose card uses a script

**Files:**
- Modify: `src/modules/decks/domain/preview.ts` (add `usesScript`)
- Modify: `src/modules/decks/application/catalogue.ts` (`DeckPageResult.scripts`, `deckPage`)
- Modify: `src/modules/decks/ui/DeckView.tsx` (passes `script` per note)
- Modify: `src/modules/decks/ui/PreviewCarousel.tsx` (notice)
- Modify: `src/modules/decks/catalogue-messages.ts` (`deck.scriptNotice` FR/EN)
- Test: `tests/decks.preview.test.ts`, `tests/decks.page.ui.test.tsx`

**Interfaces:**
- Produces:
  - `usesScript(notetype: Notetype, note: Note): boolean`, true when `/<script\b/i` matches the front or back of `notetype.templates[0]` (the template `previewCard` renders) or any field value of the note.
  - `DeckPageResult` (`found`) adds `scripts: readonly boolean[]`: per preview note index, as `preview(index, …)` uses it.
  - The `PreviewCarousel` prop `notes: readonly { front: string; back: string; script: boolean }[]`.
  - `catalogueMessages[locale].deck.scriptNotice: string` (copy in Global Constraints).

**Why the page reads the stored preview.** The notice sits on the deck page, which never builds a card document, and the store gives the page only a count of notes (`catalogue-store.ts`, `previews`). `deckPage` therefore reads `deps.store.preview(deck.id, edition.code)` through `parsePreview`. This is the small stored preview (5 notes at most), never the deck.json. It maps the notes to `usesScript(notetype, note)`, with `false` when the notetype is missing, and `[]` when there is no preview. It runs only on the `found` path.

- [ ] **Step 1: Write the failing tests**
  - `usesScript: a <script> in the shown template or a field, any case`:
    - true for a template front with `<SCRIPT>x</SCRIPT>`, a back with `<script type="module">`, and a field `<script>x</script>`.
    - false for `<noscript>`, `<scripts>`, `&lt;script&gt;`, and a `<script>` only in `templates[1]`.
  - `deck page: scripts flags the preview notes whose card uses a script`. In `fakeStore`, the `en` preview gets a first note whose notetype template holds `<script>`. `deckPage` for edition `en` returns `scripts` starting with `true`, and `false` for a note without one. An edition with no preview returns `[]`.
  - `tests/decks.page.ui.test.tsx`: `found()` gains `scripts: []`, overridable.
    - `preview carousel: the script notice under a note whose card uses a script`: render with `scripts: [true, false, false, false, false]`. `within(preview).getByText(t.scriptNotice)` exists on note 1. After `t.nextNote`, `queryByText(t.scriptNotice)` is null.
    - `scriptNotice` copy is pinned: FR `'Cette carte utilise un script : elle s’affiche entièrement dans Anki.'`, EN `'This card uses a script: it shows fully in Anki.'`.

- [ ] **Step 2: Run the tests to check they fail**
  Run: `node --import tsx --test tests/decks.preview.test.ts tests/decks.page.ui.test.tsx`
  Expected: FAIL (`usesScript` is not exported, and no `scriptNotice`)

- [ ] **Step 3: Implement.** The notice is `<p className="text-sm text-muted-foreground">{t.scriptNotice}</p>`, between the frames' grid and the carousel buttons. It renders only when `note.script` is true. `DeckView` builds `script: page.scripts[i] ?? false`.

- [ ] **Step 4: Run the tests to check they pass**
  Run: `pnpm test:unit`
  Expected: PASS

- [ ] **Step 5: Hand over to the controller for the commit.** Suggested message: `feat(decks): say when a previewed card relies on a script`

---

### Task 4: The carousel fits each frame to its card; frame suited to the dark theme

**Files:**
- Modify: `src/modules/decks/application/preview-height.ts` (add the clamp)
- Modify: `src/modules/decks/ui/PreviewCarousel.tsx`
- Modify: `tests/theme-contrast.test.ts` (the allowed `bg-white` line follows the new className)
- Test: `tests/decks.preview.test.ts`, `tests/decks.page.ui.test.tsx`

**Interfaces:**
- Consumes: `PREVIEW_HEIGHT_MESSAGE` (Task 1). Notes carry `script` (Task 3).
- Produces, in `preview-height.ts`:
  - `PREVIEW_MIN_HEIGHT = 160`, `PREVIEW_MAX_HEIGHT = 1200`
  - `previewFrameHeight(data: unknown): number | null`. It returns `null` unless `data` is an object with `type === PREVIEW_HEIGHT_MESSAGE` and a `height` that is a finite `number` above 0. Otherwise it returns `Math.min(PREVIEW_MAX_HEIGHT, Math.max(PREVIEW_MIN_HEIGHT, Math.ceil(height)))`.

**Page side.** Each side's iframe gets a ref. Heights are held in state keyed by the frame's `src` (`note[side]`), so a new note's frames start without one (fallback `h-96`). One `message` listener on `window` is added in `useEffect` and removed on cleanup. For each side, it applies the message only when `event.source === ref.current?.contentWindow` (never by `event.origin`, which is `'null'` for the sandbox) and `previewFrameHeight(event.data)` is not null. It then sets `style={{ height: \`${h}px\` }}`, which overrides the `h-96` class. A clamped frame scrolls inside itself, as today.

**Frame.** The figure keeps the theme tokens: `flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border bg-muted p-2`. The iframe className becomes, exactly, `block h-96 w-full rounded-md border border-border-strong bg-white [color-scheme:light]`. The card keeps its white page. A theme-coloured border frames it on the muted mat. `color-scheme: light` keeps the frame's canvas and scrollbars light under `.dark`. Update the comment above it: the frame now follows the message, and the fixed height is only the fallback. In `tests/theme-contrast.test.ts`, the `allowed` entry's `text` becomes `'className="block h-96 w-full rounded-md border border-border-strong bg-white [color-scheme:light]"'`.

- [ ] **Step 1: Write the failing tests**
  - In `tests/decks.preview.test.ts`, `previewFrameHeight: the hub's message, clamped to 160–1200; anything else ignored`:
    - `{ type: 'engrami-preview-height', height: 500 }` → 500; `500.2` → 501; `50` → 160; `5000` → 1200.
    - `null` for: height `'900'`, `NaN`, `Infinity`, `0`, `-3`; type `'other'`; `null`; `'engrami-preview-height'`.
  - In `tests/decks.page.ui.test.tsx`, use the helper `const send = (source: Window | null, data: unknown) => { fireEvent(window, new MessageEvent('message', { data, source })) }`:
    - `preview carousel: a frame takes the height its own document posts, clamped`:
      - Front frame with `send(front.contentWindow, { type: 'engrami-preview-height', height: 500 })` → `front.style.height === '500px'`, and the back frame's `style.height === ''`.
      - The same with `height: 5000` → `'1200px'`.
    - `preview carousel: messages from elsewhere or stale frames are ignored` (Review Focus 4):
      - `send(window, …)` and a forged `height: '900'` leave `style.height === ''`.
      - Keep `old = front.contentWindow`, click `t.nextNote`, then `send(old, { …, height: 700 })`: the new front frame has `style.height === ''` and still has the `h-96` class.
    - The existing carousel test's height assertion: both frames share the fallback class `h-96`, not `h-56`.
    - If jsdom gives an attached iframe no `contentWindow`, stop and report. Do not stub `MessageEvent.source` with a plain object: jsdom rejects a non-Window source.
  - `pnpm test:unit` also runs `tests/theme-contrast.test.ts`. It fails until the allowed entry matches the new line.

- [ ] **Step 2: Run the tests to check they fail**
  Run: `node --import tsx --test tests/decks.preview.test.ts tests/decks.page.ui.test.tsx`
  Expected: FAIL (`previewFrameHeight` is not exported, and the frames have no inline height)

- [ ] **Step 3: Implement** `previewFrameHeight`, the listener, the refs and the height state, and the classes above.

- [ ] **Step 4: Run the tests to check they pass**
  Run: `pnpm test:unit`
  Expected: PASS (including `theme-contrast` and `architecture`)

- [ ] **Step 5: Hand over to the controller for the commit.** Suggested message: `feat(decks): preview frames fit their card, in a frame that suits the dark theme`

---

### Task 5: Browser check on the seeded deck, then the full suite

**Files:**
- Test: `tests/e2e/decks-catalogue.spec.ts`

**Interfaces:**
- Consumes:
  - the seed's tall cloze `Extra` with its external image (Task 2)
  - the placeholder attribute `data-engrami-placeholder` (Task 2)
  - `t.scriptNotice` (Task 3)
  - the frame heights (Task 4)

- [ ] **Step 1: Write the browser checks** in the existing deck-page test, after `loadPreviews`:
  - Note 1: `preview.getByText(t.scriptNotice)` is visible (the seed's basic template holds `CARD_SCRIPT_MARKER`).
  - Note 2, after `t.nextNote` and `loadPreviews`:
    - The notice has count 0.
    - Inside `iframe[src*="/fr/1/back?"]`, the `[data-engrami-placeholder="image"]` element contains `Carte` and `Image externe, visible dans Anki`.
    - `#tall-end`'s `getBoundingClientRect().bottom` is `<= innerHeight`: the back shows to its end without cutting.
    - Polled with `expect.poll`, the back frame's `boundingBox().height` is above 600 and at most 1200.
    - The front frame (`/fr/1/front?`) is at least 160 high and shorter than the back.
  - Requests: collect `page.on('request')` URLs from before `page.goto`. None contains `elsewhere.test`.
  - The existing test `le script d’une carte ne lit ni les cookies ni la page du site` stays as it is, and still passes: the card script is blocked by the hash.

- [ ] **Step 2: Run the browser group**
  Run: `pnpm test --group=browser`
  Expected: PASS

- [ ] **Step 3: Run the full suite, once**
  Run: `pnpm test`
  Expected: `Tous les tests sont passés.`

- [ ] **Step 4: Hand over to the controller.** Report the full-suite result. The owner decides on the commit and the push.
