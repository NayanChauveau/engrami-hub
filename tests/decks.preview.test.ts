import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import vm from 'node:vm'
import {
  catalogue,
  CATALOGUE_SORTS,
  deckGone,
  deckPage,
  defaultEdition,
  previewCard,
  recentDecks,
  type CatalogueDeps,
  type CatalogueStore,
  type PublicEdition,
} from '../src/modules/decks/application/catalogue'
import {
  cardDocument,
  cardRenderer,
  placeholdExternalMedia,
  previewCSP,
  type PreviewLabels,
  previewMetaCSP,
  renderCard,
} from '../src/modules/decks/adapters/preview/card-document'
import {
  PREVIEW_HEIGHT_MESSAGE,
  PREVIEW_HEIGHT_SCRIPT,
  previewFrameHeight,
} from '../src/modules/decks/application/preview-height'
import {
  MAX_DESCRIPTION_CHARS,
  MAX_SUMMARY_SOURCE_CHARS,
  markdownText,
  parseMarkdown,
  truncateDescription,
} from '../src/modules/decks/domain/markdown'
import {
  MAX_PREVIEW_TEXT_CHARS,
  mediaName,
  mediaReferences,
  parsePreview,
  previewOf,
  type Note,
  type Notetype,
  usesScript,
} from '../src/modules/decks/domain/preview'
import { foldSearch, searchText } from '../src/modules/decks/domain/search'
import { present } from './support/present'

const basic: Notetype = {
  id: 'basic',
  name: 'Basic',
  kind: 'standard',
  fields: ['Front', 'Back', 'Extra'],
  templates: [
    { name: 'Card 1', front: '<div>{{Front}}</div>', back: '{{FrontSide}}<hr id=answer>{{Back}}' },
  ],
  css: '.card { background: url("bg.png"); } .x { background: url(missing.png) }',
}
const cloze: Notetype = {
  id: 'cloze',
  name: 'Cloze',
  kind: 'cloze',
  fields: ['Text', 'Extra'],
  templates: [{ name: 'Cloze', front: '{{cloze:Text}}', back: '{{cloze:Text}}<br>{{Extra}}' }],
  css: '',
}
const note = (fields: Record<string, string>, notetype = 'basic'): Note => ({
  notetype,
  fields,
  tags: ['verbs', 'a1'],
})
const known = new Set(['a.png', 'a b.png', 'hello.mp3', 'bg.png', 'a&b.png'])
const media = (name: string) =>
  known.has(name) ? `https://hub.test/d/alice/verbs/en/media/${encodeURIComponent(name)}` : ''

void test('renderCard: a plain field, HTML kept as is (fields are HTML in Anki)', () => {
  const html = renderCard(basic, note({ Front: '<b>go</b>', Back: 'went' }), 0, 'front', media)
  assert.equal(html, '<div><b>go</b></div>')
})

void test('renderCard: FrontSide on the back is the rendered front', () => {
  const html = renderCard(basic, note({ Front: 'go', Back: 'went' }), 0, 'back', media)
  assert.equal(html, '<div>go</div><hr id=answer>went')
  // On the front, FrontSide is empty.
  const front: Notetype = {
    ...basic,
    templates: [{ name: 'c', front: 'a{{FrontSide}}b', back: '' }],
  }
  assert.equal(renderCard(front, note({ Front: 'go' }), 0, 'front', media), 'ab')
})

void test('renderCard: cloze c1 masked on the front, revealed on the back', () => {
  const text = 'The {{c1::cat}} sat on the {{c2::mat::thing}}.'
  const fields = { Text: text, Extra: 'note' }
  assert.equal(
    renderCard(cloze, note(fields, 'cloze'), 0, 'front', media),
    'The <span class="cloze">[...]</span> sat on the mat.',
  )
  assert.equal(
    renderCard(cloze, note(fields, 'cloze'), 0, 'back', media),
    'The <span class="cloze">cat</span> sat on the mat.<br>note',
  )
  // A hint is shown in place of [...]; the first deletion is the lowest number.
  const hinted = { Text: '{{c3::Paris::capital}} and {{c2::Rome::city}}', Extra: '' }
  assert.equal(
    renderCard(cloze, note(hinted, 'cloze'), 0, 'front', media),
    'Paris and <span class="cloze">[city]</span>',
  )
})

void test('renderCard: conditional sections, empty and filled', () => {
  const nt: Notetype = {
    ...basic,
    templates: [
      {
        name: 'c',
        front: '{{#Extra}}[{{Extra}}]{{/Extra}}{{^Extra}}none{{/Extra}}|{{#Back}}B{{/Back}}',
        back: '',
      },
    ],
  }
  assert.equal(
    renderCard(nt, note({ Front: 'f', Back: 'b', Extra: '' }), 0, 'front', media),
    'none|B',
  )
  assert.equal(
    renderCard(nt, note({ Front: 'f', Back: '<br> ', Extra: 'x' }), 0, 'front', media),
    '[x]|',
  )
  // Nested sections.
  const nested: Notetype = {
    ...basic,
    templates: [{ name: 'c', front: '{{#Front}}a{{#Back}}b{{/Back}}c{{/Front}}', back: '' }],
  }
  assert.equal(renderCard(nested, note({ Front: 'f', Back: '' }), 0, 'front', media), 'ac')
})

void test('renderCard: unknown filters are dropped without error, unknown fields are empty', () => {
  const nt: Notetype = {
    ...basic,
    templates: [
      {
        name: 'Card 1',
        front:
          '{{hint:Front}}/{{text:furigana:Back}}/{{tts en_US:Front}}/{{Nope}}/{{Tags}}/{{Type}}/{{Card}}',
        back: '{{/Back}}{{#Missing}}x',
      },
    ],
  }
  assert.equal(
    renderCard(nt, note({ Front: 'go', Back: 'went' }), 0, 'front', media),
    'go/went/go//verbs a1/Basic/Card 1',
  )
  // Unbalanced tags never throw.
  assert.doesNotThrow(() => renderCard(nt, note({ Front: 'go' }), 0, 'back', media))
  // A template index out of range renders nothing.
  assert.equal(renderCard(nt, note({ Front: 'go' }), 3, 'front', media), '')
})

void test('renderCard: media references become the hub URLs; unknown names are dropped', () => {
  const nt: Notetype = {
    ...basic,
    templates: [{ name: 'c', front: '{{Front}}', back: '' }],
  }
  const html = renderCard(
    nt,
    note({
      Front:
        '<img src="a.png"><img SRC=\'a%20b.png\'><img src=a&amp;b.png>[sound:hello.mp3]' +
        '<img src="nope.png">[sound:nope.mp3]<img src="https://elsewhere.test/x.png">',
    }),
    0,
    'front',
    media,
  )
  assert.equal(
    html,
    '<img src="https://hub.test/d/alice/verbs/en/media/a.png">' +
      '<img src="https://hub.test/d/alice/verbs/en/media/a%20b.png">' +
      '<img src="https://hub.test/d/alice/verbs/en/media/a%26b.png">' +
      '<audio controls src="https://hub.test/d/alice/verbs/en/media/hello.mp3"></audio>' +
      '<img src="">' +
      '<img src="https://elsewhere.test/x.png">',
  )
})

const MEDIA_BASE = 'https://hub.test/d/alice/verbs/en/media/'
const HASH = `sha256-${createHash('sha256').update(PREVIEW_HEIGHT_SCRIPT, 'utf8').digest('base64')}`
const FR: PreviewLabels = {
  lang: 'fr',
  image: 'Image externe, visible dans Anki',
  audio: 'Son externe, disponible dans Anki',
  video: 'Vidéo externe, visible dans Anki',
}
const M = MEDIA_BASE
const STYLE =
  'display:inline-block;box-sizing:border-box;max-width:100%;min-width:10em;margin:2px;padding:.75em 1em;border:1px dashed #9a98b0;border-radius:6px;background:#f6f6f9;color:#4a4960;font:13px/1.4 system-ui,sans-serif;text-align:center;vertical-align:middle'
const placeholder = (kind: 'image' | 'audio' | 'video', text: string) =>
  `<span lang="fr" data-engrami-placeholder="${kind}" style="${STYLE}">${text}</span>`
const place = (html: string) => placeholdExternalMedia(html, M, FR)
const sha = (text: string) => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`

void test('cardDocument: the notetype CSS (media rewritten) and the card in one document', () => {
  const doc = cardDocument(basic, '<p>go</p>', media, {
    mediaBase: MEDIA_BASE,
    lang: 'en-GB',
    title: 'Basic <1>',
    scriptHash: HASH,
    labels: FR,
  })
  // The policy (without sandbox, which a meta cannot set) is the head's first element: scripts stay
  // blocked even if the header were lost.
  assert.ok(
    doc.startsWith(
      `<!doctype html><html lang="en-GB"><head><meta http-equiv="Content-Security-Policy" content="${previewMetaCSP(MEDIA_BASE, HASH)}">`,
    ),
    doc.slice(0, 300),
  )
  assert.ok(doc.includes('<meta charset="utf-8">'))
  assert.ok(doc.includes('<title>Basic &lt;1&gt;</title>'))
  assert.ok(doc.includes('url("https://hub.test/d/alice/verbs/en/media/bg.png")'))
  assert.ok(doc.includes('url("")'))
  assert.ok(doc.includes('<body class="card"><p>go</p></body>'))
  // A language that is not a language tag is left out; </style can never close the style element.
  const odd = cardDocument(
    { ...basic, css: 'a { content: "</STYLE><script>x()</script>" }' },
    '',
    media,
    { mediaBase: MEDIA_BASE, lang: 'en" onload="x', title: 't', scriptHash: HASH, labels: FR },
  )
  assert.ok(odd.startsWith('<!doctype html><html><head>'))
  assert.equal((odd.match(/<\/style/gi) ?? []).length, 1, 'only the real closing tag')
  assert.ok(odd.includes('<\\/STYLE>'))
})

void test('previewCSP: the brief policy tightened, the hub’s script only, sandboxed without allow-same-origin', () => {
  const policy = previewCSP(MEDIA_BASE, HASH)
  assert.equal(
    policy,
    `default-src 'none'; script-src '${HASH}'; img-src ${MEDIA_BASE}; media-src ${MEDIA_BASE}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors 'self'`,
  )
  assert.ok(!policy.includes('allow-same-origin'))
  assert.equal(
    previewMetaCSP(MEDIA_BASE, HASH),
    `default-src 'none'; script-src '${HASH}'; img-src ${MEDIA_BASE}; media-src ${MEDIA_BASE}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`,
  )
  const scripts = /script-src ([^;]*)/.exec(policy)?.[1]
  assert.equal(scripts, `'${HASH}'`) // one token: no 'unsafe-inline', no origin
})

void test('cardDocument: the hub’s height script alone in the head, before the card’s CSS and markup, pinned by its hash', () => {
  const doc = cardDocument(basic, '<form name="body"></form><script>alert(1)</script>', media, {
    mediaBase: MEDIA_BASE,
    title: 't',
    scriptHash: HASH,
    labels: FR,
  })
  const at = doc.indexOf(`<script>${PREVIEW_HEIGHT_SCRIPT}</script>`)
  assert.ok(at > doc.indexOf('<title>'))
  assert.ok(at < doc.indexOf('<style>'))
  assert.ok(at < doc.indexOf('<body'))
  const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '')
  assert.equal(sha(scripts[0] ?? ''), HASH)
  const meta = /Content-Security-Policy" content="([^"]*)"/.exec(doc)?.[1] ?? ''
  assert.ok(meta.includes(`script-src '${HASH}'`))
  assert.deepEqual(scripts.slice(1), ['alert(1)'], 'the card’s script stays in the body')
  assert.notEqual(sha('alert(1)'), HASH)
})

void test('placeholdExternalMedia: the edition’s media are kept as they are', () => {
  for (const html of [
    `<img src="${M}a.png" alt="a">`,
    `<audio controls src="${M}s.mp3"></audio>`,
    `<video src="${M}v.mp4"></video>`,
    '<img src="">',
    '<img alt="x">',
  ])
    assert.equal(place(html), html)
})

void test('placeholdExternalMedia: a media base written with an upper-case host or default port still matches', () => {
  const html = `<img src="${M}a.png" alt="a">`
  assert.equal(
    placeholdExternalMedia(html, 'https://HUB.test:443/d/alice/verbs/en/media/', FR),
    html,
  )
  // An unparsable base keeps nothing: everything is external.
  assert.match(placeholdExternalMedia(html, 'not a url', FR), /data-engrami-placeholder="image"/)
})

void test('placeholdExternalMedia: an external image becomes a placeholder keeping its alt text', () => {
  const out = place('<p><img src="https://elsewhere.test/x.png" alt="Carte &amp; légende"></p>')
  assert.equal(
    out,
    `<p>${placeholder('image', 'Carte &amp; légende<br>Image externe, visible dans Anki')}</p>`,
  )
  assert.ok(!out.includes('elsewhere.test'))
})

void test('placeholdExternalMedia: relative, rooted, protocol-relative, data: and look-alike sources are external', () => {
  for (const src of [
    'img/x.png',
    '../x.png',
    '/x.png',
    '//cdn.test/x.png',
    'data:image/png;base64,AAAA',
    `${M.replace('media/', 'media-evil/')}x.png`,
    `${M}../x.png`,
  ])
    assert.ok(place(`<img src="${src}">`).includes('data-engrami-placeholder="image"'), src)
})

void test('placeholdExternalMedia: srcset and sizes dropped; picture sources removed', () => {
  assert.equal(
    place(`<img src="${M}a.png" srcset="https://elsewhere.test/2x.png 2x" sizes="50vw">`),
    `<img src="${M}a.png">`,
  )
  assert.equal(
    place('<img srcset="https://elsewhere.test/x.png">'),
    placeholder('image', 'Image externe, visible dans Anki'),
  )
  assert.equal(
    place(
      `<picture><source srcset="https://elsewhere.test/x.webp"><img src="${M}a.png"></picture>`,
    ),
    `<picture><img src="${M}a.png"></picture>`,
  )
})

void test('placeholdExternalMedia: audio and video outside the media become placeholders', () => {
  assert.equal(
    place('<audio controls src="https://elsewhere.test/a.mp3"></audio>'),
    placeholder('audio', 'Son externe, disponible dans Anki'),
  )
  assert.equal(
    place(
      `<video controls><source src="https://elsewhere.test/v.mp4"><source src="${M}v.mp4"></video>`,
    ),
    `<video controls><source src="${M}v.mp4"></video>`,
  )
  assert.equal(
    place('<video><source src="https://elsewhere.test/v.mp4">Fallback</video>'),
    placeholder('video', 'Vidéo externe, visible dans Anki'),
  )
  assert.equal(
    place(`<video src="${M}v.mp4" poster="https://elsewhere.test/p.png"></video>`),
    `<video src="${M}v.mp4"></video>`,
  )
})

void test('placeholdExternalMedia: audio and video edge cases', () => {
  // An external own `src` is dropped when an internal source is kept (the browser prefers `src`).
  assert.equal(
    place(`<video src="https://elsewhere.test/v.mp4"><source src="${M}v.mp4"></video>`),
    `<video><source src="${M}v.mp4"></video>`,
  )
  // A `</video` inside a child's attribute does not close the element.
  const quoted = `<video><source title="</video>" src="${M}v.mp4"></video>`
  assert.equal(place(quoted), quoted)
  // No closing tag: the opening tag alone is replaced, its content still processed.
  assert.equal(
    place(
      `<video src="https://elsewhere.test/v.mp4">x<source src="https://elsewhere.test/w.mp4"><img src="${M}a.png">`,
    ),
    `${placeholder('video', 'Vidéo externe, visible dans Anki')}x<img src="${M}a.png">`,
  )
  // A nested media element is fallback content: dropped with an external `src`.
  assert.equal(
    place(`<video src="${M}v.mp4"><audio src="https://elsewhere.test/a.mp3"></video>`),
    `<video src="${M}v.mp4"></video>`,
  )
  // An empty `src` (a file missing from the edition) and no source at all are not external.
  for (const html of ['<audio src=""></audio>', '<video></video>', '<audio controls></audio>'])
    assert.equal(place(html), html)
})

void test('placeholdExternalMedia: tag spellings', () => {
  const image = 'Image externe, visible dans Anki'
  assert.equal(
    place('<IMG SRC=https://elsewhere.test/x.png ALT=x>'),
    placeholder('image', `x<br>${image}`),
  )
  assert.equal(
    place('<img alt="a > b" src="https://elsewhere.test/x.png">'),
    placeholder('image', `a &gt; b<br>${image}`),
  )
  assert.equal(place('<img src="https://elsewhere.test/x.png"/>'), placeholder('image', image))
  assert.equal(
    place('<imgx src="https://elsewhere.test/x.png">'),
    '<imgx src="https://elsewhere.test/x.png">',
  )
})

void test('cardDocument: an external image in the body comes out as the placeholder', () => {
  const doc = cardDocument(basic, '<img src="https://elsewhere.test/x.png">', media, {
    mediaBase: MEDIA_BASE,
    title: 't',
    scriptHash: HASH,
    labels: FR,
  })
  assert.ok(
    doc.includes(
      `<body class="card">${placeholder('image', 'Image externe, visible dans Anki')}</body>`,
    ),
  )
  assert.ok(!doc.includes('elsewhere.test'))
})

void test('height script: posts { type, height } to the parent once per height', () => {
  let height = 320.2
  const posted: unknown[] = []
  const listeners: [string, () => void][] = []
  const observers: (() => void)[] = []
  const context = {
    document: { documentElement: { getBoundingClientRect: () => ({ height }) } },
    window: {
      parent: {
        postMessage: (message: unknown, origin: unknown) => posted.push([message, origin]),
      },
      addEventListener: (type: string, listener: () => void) => listeners.push([type, listener]),
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        observers.push(callback)
      }
      observe() {
        /* the callback is fired by the test */
      }
    },
  }
  vm.runInNewContext(PREVIEW_HEIGHT_SCRIPT, context)
  assert.equal(listeners[0]?.[0], 'load')
  observers[0]?.()
  const message = { type: PREVIEW_HEIGHT_MESSAGE, height: 321 }
  // Through JSON: the objects come from the script's own realm.
  const sent = () => JSON.parse(JSON.stringify(posted)) as unknown
  assert.deepEqual(sent(), [[message, '*']])
  observers[0]?.()
  assert.equal(posted.length, 1, 'the same height is not posted twice')
  height = 700
  for (const [type, listener] of listeners) if (type === 'load') listener()
  assert.deepEqual((sent() as unknown[])[1], [{ type: 'engrami-preview-height', height: 700 }, '*'])
})

void test('previewOf: an oversized notetype (CSS or template) is left out with its notes', () => {
  const huge = 'x'.repeat(200_001)
  const deck = {
    deck: { language: ['fr', 'en'] },
    notetypes: [
      { ...basic, id: 'big-css', css: huge },
      { ...basic, id: 'big-tpl', templates: [{ name: 'c', front: huge, back: '' }] },
      { ...basic, id: 'ok' },
    ],
    notes: [
      { notetype: 'big-css', fields: { Front: '1' }, tags: [] },
      { notetype: 'big-tpl', fields: { Front: '2' }, tags: [] },
      { notetype: 'ok', fields: { Front: '3' }, tags: [] },
    ],
    media: [],
  }
  const preview = previewOf(deck)
  assert.deepEqual(
    preview.notetypes.map((n) => n.id),
    ['ok'],
  )
  assert.deepEqual(
    preview.notes.map((n) => n.fields['Front']),
    ['3'],
  )
  // The edition's first language, for the document's lang.
  assert.equal(preview.language, 'fr')
})

void test('previewOf: at most 5 notes, one per notetype first, then in file order', () => {
  const nt = (id: string) => ({
    ...basic,
    id,
    templates: [{ name: 'c', front: '{{Front}}', back: '' }],
  })
  const deck = {
    deck: { id: 'x' },
    notetypes: [nt('a'), nt('b'), nt('c'), { ...cloze, css: '.c { background: url(bg.png) }' }],
    notes: [
      { guid: '1', notetype: 'a', deck: '', fields: { Front: '1' }, tags: [] },
      { guid: '2', notetype: 'a', deck: '', fields: { Front: '<img src="a.png">' }, tags: [] },
      { guid: '3', notetype: 'b', deck: '', fields: { Front: '3' }, tags: [] },
      { guid: '4', notetype: 'a', deck: '', fields: { Front: '4' }, tags: [] },
      { guid: '5', notetype: 'cloze', deck: '', fields: { Text: '[sound:hello.mp3]' }, tags: [] },
      { guid: '6', notetype: 'a', deck: '', fields: { Front: '<img src="nope.png">' }, tags: [] },
      { guid: '7', notetype: 'c', deck: '', fields: { Front: '7' }, tags: ['t'] },
    ],
    media: [
      { filename: 'a.png', sha256: 'x', size: 1 },
      { filename: 'hello.mp3', sha256: 'x', size: 1 },
      { filename: 'bg.png', sha256: 'x', size: 1 },
      { filename: 'unused.png', sha256: 'x', size: 1 },
    ],
  }
  const preview = previewOf(deck)
  assert.deepEqual(
    preview.notes.map((n) => n.fields['Front'] ?? n.fields['Text']),
    ['1', '3', '[sound:hello.mp3]', '7', '<img src="a.png">'],
  )
  assert.deepEqual(
    preview.notetypes.map((n) => n.id),
    ['a', 'b', 'c', 'cloze'],
  )
  // Only the listed files these notes and notetypes refer to.
  assert.deepEqual(preview.media, ['a.png', 'bg.png', 'hello.mp3'])
  assert.deepEqual(present(preview.notes[3]).tags, ['t'])
  // Stored, then read back unchanged; anything malformed is null.
  assert.deepEqual(parsePreview(JSON.parse(JSON.stringify(preview))), preview)
  assert.equal(parsePreview(null), null)
  assert.equal(parsePreview({ notes: 'x' }), null)
  // A malformed deck.json gives an empty preview, never an error.
  assert.deepEqual(previewOf({ notes: [{ notetype: 'zz' }] }), {
    notetypes: [],
    notes: [],
    media: [],
  })
})

void test('mediaReferences: the format patterns, unescaped and percent-decoded', () => {
  assert.deepEqual(
    mediaReferences(
      '<img src="a%20b.png"> <img src=\'c&amp;d.png\'> [sound:e.mp3] url(f.png) url("g.png") ' +
        '<img src="http://x/y.png"> <img src="/abs.png"> <img src="data:image/png;base64,x"> <img src="{{Front}}">',
    ),
    ['a b.png', 'c&d.png', 'e.mp3', 'f.png', 'g.png'],
  )
})

void test('search: case- and accent-insensitive folding of the name and description', () => {
  assert.equal(foldSearch('Verbes IRRÉGULIERS à Noël'), 'verbes irreguliers a noel')
  assert.equal(searchText('Être', 'Les **verbes**'), 'etre\nles **verbes**')
  assert.equal(searchText('Être', null), 'etre')
})

void test('markdown: blocks and inline marks, never raw HTML, only safe links', () => {
  const blocks = parseMarkdown(
    '# Title\n\nSome **bold**, *em* and `code` <script>x</script>.\n[site](https://ex.test) [bad](javascript:alert)\n\n- one\n- two\n\n1. first\n\n```\n<b>raw</b>\n```\n\n> quoted',
  )
  assert.deepEqual(blocks[0], {
    kind: 'heading',
    level: 1,
    content: [{ kind: 'text', text: 'Title' }],
  })
  const paragraph = present(blocks[1])
  assert.equal(paragraph.kind, 'paragraph')
  assert.deepEqual(paragraph.content, [
    { kind: 'text', text: 'Some ' },
    { kind: 'strong', content: [{ kind: 'text', text: 'bold' }] },
    { kind: 'text', text: ', ' },
    { kind: 'em', content: [{ kind: 'text', text: 'em' }] },
    { kind: 'text', text: ' and ' },
    { kind: 'code', text: 'code' },
    { kind: 'text', text: ' <script>x</script>. ' },
    { kind: 'link', href: 'https://ex.test', content: [{ kind: 'text', text: 'site' }] },
    { kind: 'text', text: ' ' },
    { kind: 'text', text: 'bad' },
  ])
  assert.deepEqual(blocks[2], {
    kind: 'list',
    ordered: false,
    items: [[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two' }]],
  })
  assert.deepEqual(blocks[3], {
    kind: 'list',
    ordered: true,
    items: [[{ kind: 'text', text: 'first' }]],
  })
  assert.deepEqual(blocks[4], { kind: 'codeblock', text: '<b>raw</b>' })
  assert.deepEqual(blocks[5], { kind: 'quote', content: [{ kind: 'text', text: 'quoted' }] })
  assert.deepEqual(parseMarkdown('   \n'), [])
})

// --- Catalogue and deck page use cases, on a fake store. ---

const edition = (
  code: string,
  languages: string[],
  over: Partial<PublicEdition> = {},
): PublicEdition => ({
  code,
  name: `Deck ${code}`,
  description: `About ${code}`,
  icon: null,
  languages,
  license: 'CC-BY-4.0',
  homepage: 'https://ex.test',
  notes: 12,
  version: 'v2',
  receivedAt: new Date('2026-11-26T10:00:00Z'),
  versions: [
    { version: 'v2', receivedAt: new Date('2026-11-26T10:00:00Z'), notes: 12 },
    { version: 'v1', receivedAt: new Date('2026-11-20T10:00:00Z'), notes: 10 },
  ],
  previews: 2,
  ...over,
})

function fakeStore(
  decks: Record<
    string,
    { id: number; status: 'pending' | 'approved' | 'hidden'; customerId: number | null }
  >,
) {
  const calls: string[] = []
  const preview = previewOf({
    notetypes: [
      {
        ...basic,
        id: 'scripted',
        templates: [{ name: 'Card 1', front: '<script>x</script>{{Front}}', back: '{{Back}}' }],
      },
      basic,
    ],
    notes: [
      { notetype: 'scripted', fields: { Front: 'zero', Back: 'b', Extra: '' }, tags: [] },
      { notetype: 'basic', fields: { Front: '<img src="a.png">', Back: 'b', Extra: '' }, tags: [] },
      { notetype: 'basic', fields: { Front: 'two', Back: 'b', Extra: '' }, tags: [] },
    ],
    media: [{ filename: 'a.png' }],
  })
  const store: CatalogueStore = {
    search: async (input) => {
      calls.push(`search:${JSON.stringify(input)}`)
      return {
        total: 41,
        decks: [
          {
            handle: 'alice',
            deckId: 'verbs',
            updatedAt: new Date('2026-11-26T10:00:00Z'),
            rating: null,
            authorDeleted: false,
            followers: 3,
            editions: [
              {
                code: 'en',
                name: 'Verbs',
                description: 'English',
                icon: '📘',
                languages: ['en'],
                notes: 120,
              },
              {
                code: 'fr',
                name: 'Verbes',
                description: 'Français',
                icon: null,
                languages: ['fr', 'en'],
                notes: 80,
              },
            ],
          },
        ],
      }
    },
    languages: async () => {
      calls.push('languages')
      return ['en', 'fr']
    },
    deck: async (handle, deckId) => {
      calls.push(`deck:${handle}/${deckId}`)
      return decks[`${handle}/${deckId}`] ?? null
    },
    editions: async () => [edition('zh', ['zh']), edition('en', ['en-GB']), edition('fr', ['fr'])],
    followers: async () => 2,
    preview: async (_deck, code) => (code === 'en' ? preview : null),
  }
  const deps: CatalogueDeps = {
    store,
    origin: 'https://hub.test',
    renderCard: cardRenderer(HASH),
  }
  return { deps, calls }
}

void test('catalogue: 20 per page, query folded, language checked, edition of the visitor', async () => {
  const { deps, calls } = fakeStore({})
  const result = await catalogue(deps, {
    q: '  Verbes IRRÉGULIERS ',
    lang: 'FR',
    page: '3',
    locale: 'fr',
  })
  assert.deepEqual(calls, [
    `search:${JSON.stringify({ query: 'verbes irreguliers', language: 'fr', sort: 'updated', locale: 'fr', offset: 40, limit: 20 })}`,
    'languages',
  ])
  assert.equal(result.sort, 'updated')
  assert.equal(result.page, 3)
  assert.equal(result.pageCount, 3)
  assert.equal(result.total, 41)
  assert.deepEqual(result.languages, ['en', 'fr'])
  const card = present(result.decks[0])
  // The French visitor sees the French edition's name, description and languages.
  assert.deepEqual(
    { name: card.name, description: card.description, languages: card.languages },
    { name: 'Verbes', description: 'Français', languages: ['fr', 'en'] },
  )
  // The French edition has no icon of its own: the card shows none (initial), not the English one.
  assert.equal(card.icon, null)
  // The entry's follower count reaches its card.
  assert.equal(card.followers, 3)
  assert.deepEqual(card.editions, ['en', 'fr'])
  assert.equal(card.authorDeleted, false)
  assert.equal(card.href, '/fr/d/alice/verbs')
  // The shown edition's notes and the author's handle, for the card's pills.
  assert.equal(card.notes, 80)
  assert.equal(card.handle, 'alice')

  const english = await catalogue(deps, {
    q: undefined,
    lang: 'x"; drop',
    page: 'abc',
    locale: 'en',
  })
  assert.equal(english.page, 1)
  assert.equal(english.language, '')
  assert.equal(present(english.decks[0]).name, 'Verbs')
  assert.equal(present(english.decks[0]).icon, '📘')
  assert.match(
    present(calls.at(-2)),
    /"query":"","language":"","sort":"updated","locale":"en","offset":0/,
  )
  assert.equal(present(english.decks[0]).notes, 120)
})

void test('catalogue: sorted by update (default), name or notes; anything else is update', async () => {
  assert.deepEqual(CATALOGUE_SORTS, ['updated', 'name', 'notes'])
  const { deps, calls } = fakeStore({})
  const sortOf = async (sort: string | undefined) => {
    const result = await catalogue(deps, {
      q: undefined,
      lang: undefined,
      page: undefined,
      sort,
      locale: 'fr',
    })
    const sent = present(calls.filter((call) => call.startsWith('search:')).at(-1))
    return {
      result: result.sort,
      sent: (JSON.parse(sent.slice('search:'.length)) as { sort: string }).sort,
    }
  }
  assert.deepEqual(await sortOf('name'), { result: 'name', sent: 'name' })
  assert.deepEqual(await sortOf('notes'), { result: 'notes', sent: 'notes' })
  assert.deepEqual(await sortOf(undefined), { result: 'updated', sent: 'updated' })
  for (const odd of ['NAME', 'popular', '', "name'; drop", 'updated '])
    assert.deepEqual(await sortOf(odd), { result: 'updated', sent: 'updated' }, odd)
})

void test('recent decks: only the newest N approved decks, without the languages query', async () => {
  const { deps, calls } = fakeStore({})
  const decks = await recentDecks(deps, { locale: 'en', limit: 6 })
  assert.deepEqual(calls, [
    `search:${JSON.stringify({ query: '', language: '', sort: 'updated', locale: 'en', offset: 0, limit: 6 })}`,
  ])
  assert.equal(decks.length, 1)
  const card = present(decks[0])
  assert.deepEqual(
    { name: card.name, href: card.href, notes: card.notes, icon: card.icon },
    { name: 'Verbs', href: '/en/d/alice/verbs', notes: 120, icon: '📘' },
  )
})

void test('default edition: the visitor’s language, otherwise the first by code', () => {
  const editions = [edition('zh', ['zh']), edition('en', ['en-GB']), edition('bi', ['fr', 'de'])]
  assert.equal(defaultEdition(editions, 'en')?.code, 'en')
  assert.equal(defaultEdition(editions, 'fr')?.code, 'bi')
  assert.equal(defaultEdition([edition('zh', ['zh']), edition('ja', ['ja'])], 'fr')?.code, 'ja')
  assert.equal(defaultEdition([], 'fr'), null)
})

void test('usesScript: a <script> in the shown template or a field, any case', () => {
  const withTemplates = (front: string, back: string, second = ''): Notetype => ({
    ...basic,
    templates: [
      { name: 'Card 1', front, back },
      { name: 'Card 2', front: second, back: second },
    ],
  })
  const plain = note({ Front: 'a', Back: 'b', Extra: '' })
  for (const [notetype, n] of [
    [withTemplates('<SCRIPT>x</SCRIPT>', ''), plain],
    [withTemplates('', '<script type="module">'), plain],
    [basic, note({ Front: '<script>x</script>', Back: '', Extra: '' })],
  ] as const)
    assert.equal(usesScript(notetype, n), true)
  for (const [notetype, n] of [
    [withTemplates('<noscript>x</noscript>', ''), plain],
    [withTemplates('<scripts>', ''), plain],
    [basic, note({ Front: '&lt;script&gt;', Back: '', Extra: '' })],
    [withTemplates('', '', '<script>x</script>'), plain],
  ] as const)
    assert.equal(usesScript(notetype, n), false)
})

void test('deck page: scripts flags the preview notes whose card uses a script', async () => {
  const { deps } = fakeStore({ 'alice/verbs': { id: 1, status: 'approved', customerId: 7 } })
  const input = {
    handle: 'alice',
    deckId: 'verbs',
    locale: 'en' as const,
    viewer: async () => null,
  }
  const en = await deckPage(deps, { ...input, edition: 'en' })
  assert.equal(en.kind === 'found' && en.scripts[0], true)
  assert.equal(en.kind === 'found' && en.scripts[1], false)
  const fr = await deckPage(deps, { ...input, edition: 'fr' })
  assert.deepEqual(fr.kind === 'found' && fr.scripts, [])
})

void test('deck page: approved for all, pending for its author only, hidden is gone', async () => {
  const { deps } = fakeStore({
    'alice/verbs': { id: 1, status: 'approved', customerId: 7 },
    'alice/wip': { id: 2, status: 'pending', customerId: 7 },
    'alice/old': { id: 3, status: 'hidden', customerId: 7 },
    'alice/orphan': { id: 4, status: 'approved', customerId: null },
  })
  const anonymous = async () => null
  const page = await deckPage(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: undefined,
    locale: 'en',
    viewer: anonymous,
  })
  assert.equal(page.kind, 'found')
  assert.equal(page.edition.code, 'en')
  assert.deepEqual(
    page.editions.map((e) => e.code),
    ['en', 'fr', 'zh'],
  )
  assert.equal(page.address('en'), 'https://hub.test/d/alice/verbs/en/')
  assert.equal(page.status, 'approved')
  // The preview documents carry the visitor's locale, for their placeholders.
  assert.equal(page.preview(0, 'front'), '/preview/alice/verbs/en/0/front?locale=en')
  assert.equal(page.authorDeleted, false)
  assert.equal(page.followers, 2)
  // An edition chosen by the address, and an unknown one falls back to the default.
  const fr = await deckPage(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'fr',
    locale: 'en',
    viewer: anonymous,
  })
  assert.equal(fr.kind === 'found' && fr.edition.code, 'fr')
  const unknown = await deckPage(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'xx',
    locale: 'fr',
    viewer: anonymous,
  })
  assert.equal(unknown.kind === 'found' && unknown.edition.code, 'fr')

  const orphan = await deckPage(deps, {
    handle: 'alice',
    deckId: 'orphan',
    edition: undefined,
    locale: 'fr',
    viewer: anonymous,
  })
  assert.equal(orphan.kind, 'found')
  assert.equal(orphan.authorDeleted, true)

  const pending = { handle: 'alice', deckId: 'wip', edition: undefined, locale: 'fr' as const }
  assert.equal((await deckPage(deps, { ...pending, viewer: anonymous })).kind, 'missing')
  assert.equal((await deckPage(deps, { ...pending, viewer: async () => 8 })).kind, 'missing')
  assert.equal((await deckPage(deps, { ...pending, viewer: async () => 7 })).kind, 'found')
  const hidden = { handle: 'alice', deckId: 'old', edition: undefined, locale: 'fr' as const }
  assert.equal((await deckPage(deps, { ...hidden, viewer: async () => 7 })).kind, 'gone')
  for (const [handle, deckId] of [
    ['Alice', 'verbs'],
    ['alice', 'Verbs'],
    ['nobody', 'verbs'],
  ] as const)
    assert.equal(
      (
        await deckPage(deps, {
          handle,
          deckId,
          edition: undefined,
          locale: 'fr',
          viewer: anonymous,
        })
      ).kind,
      'missing',
    )
})

void test('preview card: an approved deck’s card in its document, public; others not found', async () => {
  const { deps } = fakeStore({
    'alice/verbs': { id: 1, status: 'approved', customerId: 7 },
    'alice/wip': { id: 2, status: 'pending', customerId: 7 },
    'alice/old': { id: 3, status: 'hidden', customerId: 7 },
  })
  const anonymous = async () => null
  const card = await previewCard(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'en',
    index: '1',
    side: 'back',
    labels: FR,
    viewer: anonymous,
  })
  assert.equal(card.kind, 'card')
  assert.equal(card.public, true)
  assert.ok(
    card.html.includes(
      '<div><img src="https://hub.test/d/alice/verbs/en/media/a.png"></div><hr id=answer>b',
    ),
  )
  assert.equal(card.csp, previewCSP(MEDIA_BASE, HASH))
  assert.ok(card.html.includes(previewMetaCSP(MEDIA_BASE, HASH)))
  const first = /<script>([\s\S]*?)<\/script>/.exec(card.html)?.[1] ?? ''
  assert.ok(card.csp.includes(`'${sha(first)}'`), 'the first script is the one the policy pins')
  const base = {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'en',
    index: '1',
    side: 'front',
    labels: FR,
    viewer: anonymous,
  }
  for (const wrong of [
    { index: '3' },
    { index: '-1' },
    { index: '01' },
    { side: 'middle' },
    { edition: 'fr' },
    { edition: '..' },
    { deckId: 'old' },
    { deckId: 'wip' },
    { handle: 'ALICE' },
  ])
    assert.equal(
      (await previewCard(deps, { ...base, ...wrong })).kind,
      'missing',
      JSON.stringify(wrong),
    )
  const own = await previewCard(deps, { ...base, deckId: 'wip', viewer: async () => 7 })
  // The pending deck's author sees its preview, never cached publicly.
  assert.equal(own.kind, 'card')
  assert.equal(own.public, false)
})

void test('pending deck: administrators see its page and preview to review it, nobody else', async () => {
  const { deps } = fakeStore({
    'alice/wip': { id: 2, status: 'pending', customerId: 7 },
    'alice/old': { id: 3, status: 'hidden', customerId: 7 },
  })
  const someone = async () => 9
  const page = (deckId: string, moderator: () => Promise<boolean>) =>
    deckPage(deps, {
      handle: 'alice',
      deckId,
      edition: undefined,
      locale: 'fr',
      viewer: someone,
      moderator,
    })
  assert.equal((await page('wip', async () => true)).kind, 'found')
  assert.equal((await page('wip', async () => false)).kind, 'missing')
  // Reviewing never brings a hidden deck back.
  assert.equal((await page('old', async () => true)).kind, 'gone')
  const card = (moderator: () => Promise<boolean>) =>
    previewCard(deps, {
      handle: 'alice',
      deckId: 'wip',
      edition: 'en',
      index: '0',
      side: 'front',
      labels: FR,
      viewer: someone,
      moderator,
    })
  const reviewed = await card(async () => true)
  assert.equal(reviewed.kind, 'card')
  assert.equal(reviewed.public, false)
  assert.equal((await card(async () => false)).kind, 'missing')
})

void test('deck gone: only a hidden deck reads as withdrawn', async () => {
  const { deps } = fakeStore({
    'alice/verbs': { id: 1, status: 'approved', customerId: 7 },
    'alice/wip': { id: 2, status: 'pending', customerId: 7 },
    'alice/old': { id: 3, status: 'hidden', customerId: 7 },
  })
  assert.equal(await deckGone(deps, { handle: 'alice', deckId: 'old' }), true)
  for (const deckId of ['verbs', 'wip', 'none'])
    assert.equal(await deckGone(deps, { handle: 'alice', deckId }), false, deckId)
})

void test('robots.txt: the add-on files and the card previews are never crawled', async () => {
  const env = process.env as Record<string, string | undefined>
  const previous = env['PUBLIC_INDEXING']
  env['PUBLIC_INDEXING'] = 'true'
  try {
    const { default: robots } = await import('../src/app/robots')
    const rules = robots().rules
    const disallow = (Array.isArray(rules) ? rules[0] : rules)?.disallow
    assert.ok(Array.isArray(disallow))
    assert.ok(disallow.includes('/d/') && disallow.includes('/preview/'))
    assert.ok(!disallow.some((path) => path.includes('/decks')), 'the catalogue stays indexable')
  } finally {
    if (previous === undefined) delete env['PUBLIC_INDEXING']
    else env['PUBLIC_INDEXING'] = previous
  }
})

void test('markdown: pathological 200 KB inputs parse in linear time', () => {
  // Linear, not fast: an absolute time limit fails on a slow CI runner. Each input is parsed at
  // 50 KB and at 200 KB (after a warm-up, best of 5); a quadratic parser takes 16 times longer on the larger one,
  // a linear one about 4 times. 8 leaves room for noise and still catches quadratic growth.
  const shapes: ((n: number) => string)[] = [
    (n) => '[a '.repeat(n / 3),
    (n) => '[a](b '.repeat(n / 6),
    (n) => '[a]('.repeat(n / 4),
    (n) => '**a '.repeat(n / 4),
    (n) => '__a '.repeat(n / 4),
    (n) => '*a '.repeat(n / 3),
    (n) => '_a '.repeat(n / 3),
    (n) => '`a '.repeat(n / 3),
    (n) => '*'.repeat(n),
    (n) => '[['.repeat(n / 2) + ']',
    (n) => `# ${' '.repeat(n)}x`,
    (n) => `- ${' '.repeat(n)}x`,
    (n) => '> '.repeat(n / 2),
  ]
  const best = (input: string) => {
    parseMarkdown(input) // warm-up: the first run pays for compilation, not for the input
    let fastest = Infinity
    for (let run = 0; run < 5; run++) {
      const start = performance.now()
      const blocks = parseMarkdown(input)
      fastest = Math.min(fastest, performance.now() - start)
      assert.ok(blocks.length >= 1)
    }
    return fastest
  }
  for (const shape of shapes) {
    const label = JSON.stringify(shape(200_000).slice(0, 8))
    // Measured up to 3 times: a busy machine (other test files run in parallel) can slow one
    // measurement down, never three in a row; a quadratic parser fails all three.
    let small = 0
    let large = Infinity
    for (let attempt = 0; attempt < 3 && !(large < Math.max(8 * small, 60)); attempt++) {
      small = best(shape(50_000))
      large = best(shape(200_000))
    }
    assert.ok(
      // 60 ms floor: a garbage collection pause on a shared runner, never a quadratic parser (which
      // already takes well over that at 50 KB, so 16 times more at 200 KB).
      large < Math.max(8 * small, 60),
      `${label}: ${large.toFixed(1)} ms at 200 KB vs ${small.toFixed(1)} ms at 50 KB`,
    )
  }
  // Text without a construct comes back whole.
  const plain = '[a '.repeat(500)
  assert.equal(markdownText(plain), plain.trim())
  // Nesting stays readable past its depth limit, as text.
  assert.equal(markdownText('**a *b [c](https://x.test) d* e**'), 'a b c d e')
})

void test('markdown: descriptions are capped for summaries and for the deck page', () => {
  assert.equal(MAX_SUMMARY_SOURCE_CHARS, 2_000)
  assert.equal(MAX_DESCRIPTION_CHARS, 20_000)
  assert.ok(markdownText('word '.repeat(10_000)).length <= MAX_SUMMARY_SOURCE_CHARS)
  assert.deepEqual(truncateDescription('short'), { text: 'short', truncated: false })
  const long = truncateDescription('x'.repeat(30_000))
  assert.equal(long.truncated, true)
  assert.equal(long.text.length, MAX_DESCRIPTION_CHARS)
  // A cut never ends on half of a character (a high surrogate without its pair).
  const emoji = '\u{1F600}'
  const atPair = truncateDescription('x'.repeat(MAX_DESCRIPTION_CHARS - 1) + emoji.repeat(3))
  assert.equal(atPair.text, 'x'.repeat(MAX_DESCRIPTION_CHARS - 1))
  assert.equal(truncateDescription(`ab${emoji}`, 3).text, 'ab')
  assert.equal(truncateDescription(`a${emoji}b`, 3).text, `a${emoji}`)
  const summary = markdownText('x'.repeat(MAX_SUMMARY_SOURCE_CHARS - 1) + emoji.repeat(3))
  assert.equal(summary, 'x'.repeat(MAX_SUMMARY_SOURCE_CHARS - 1))
  assert.ok(!/[\ud800-\udbff]$/.test(summary))
})

/** A small deterministic generator of strings over an alphabet of tricky pieces. */
function* randomTexts(pieces: string[], count: number, maxPieces: number): Generator<string> {
  let seed = 42
  const next = () => {
    seed = (seed * 48271) % 2147483647
    return seed
  }
  for (let n = 0; n < count; n++) {
    let text = ''
    const length = next() % maxPieces
    for (let k = 0; k < length; k++) text += pieces[next() % pieces.length] ?? ''
    yield text
  }
}

void test('preview scanners: same results as the reference patterns', () => {
  // The former regular expressions, kept here as the reference for the linear scanners.
  const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g
  const SOUND = /\[sound:([^\]]*)\]/g
  const URL_REF = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi
  const TAG = /\{\{([\s\S]*?)\}\}/g
  const clozeNote = (Text: string) => note({ Text, Extra: '' }, 'cloze')
  const referenceCloze = (value: string, side: 'front' | 'back') => {
    let lowest = Infinity
    for (const match of value.matchAll(CLOZE)) lowest = Math.min(lowest, Number(match[1]))
    const active = Number.isFinite(lowest) ? lowest : 1
    return value.replace(CLOZE, (_all, n: string, text: string, hint: string | undefined) => {
      if (Number(n) !== active) return text
      if (side === 'back') return `<span class="cloze">${text}</span>`
      return `<span class="cloze">[${hint ?? '...'}]</span>`
    })
  }
  const clozeOnly: Notetype = {
    ...cloze,
    templates: [{ name: 'Cloze', front: '{{cloze:Text}}', back: '{{cloze:Text}}' }],
  }
  const clozePieces = ['{{c1::', '{{c2::', '{{c', '{{', '1', '::', ':', '}}', '}', 'a', 'b', '{']
  for (const text of randomTexts(clozePieces, 4000, 14)) {
    for (const side of ['front', 'back'] as const) {
      const expected = referenceCloze(text, side)
      // Field values carry no media here, so the rewrite leaves them untouched.
      if (/src|sound/.test(expected)) continue
      assert.equal(renderCard(clozeOnly, clozeNote(text), 0, side, media), expected, text)
    }
  }
  const tagPieces = ['{{', '}}', '{', '}', 'Front', '#Front', '/Front', '^Front', ':', ' ', 'x']
  const tagged = { Front: 'F', Back: '' }
  for (const template of randomTexts(tagPieces, 3000, 12)) {
    // The reference tokenizer: same text pieces and tag bodies, in order.
    const pieces: string[] = []
    let last = 0
    for (const match of template.matchAll(TAG)) {
      pieces.push(`t:${template.slice(last, match.index)}`, `g:${match[1] ?? ''}`)
      last = match.index + match[0].length
    }
    pieces.push(`t:${template.slice(last)}`)
    const nt: Notetype = { ...basic, templates: [{ name: 'c', front: template, back: '' }] }
    // A template whose tags all render empty (unknown fields, stray closings) is its text pieces.
    const plainTags = pieces.every((piece) => {
      const body = piece.slice(2).trim()
      return piece.startsWith('t:') || (!body.includes('Front') && !/^[#^]/.test(body))
    })
    if (plainTags) {
      const expected = pieces
        .filter((piece) => piece.startsWith('t:'))
        .map((piece) => piece.slice(2))
        .join('')
      assert.equal(renderCard(nt, note(tagged), 0, 'front', media), expected, template)
    }
  }
  const refPieces = ['url(', 'URL(', 'xurl(', '[sound:', ']', '"', "'", ')', ' ', 'a.png', '(', 'b']
  for (const text of randomTexts(refPieces, 4000, 12)) {
    const expected: string[] = []
    for (const match of text.matchAll(SOUND)) expected.push(`s:${match[1]}`)
    for (const match of text.matchAll(URL_REF))
      expected.push(`u:${match[1] ?? match[2] ?? match[3]}`)
    const names = (list: string[]) =>
      list.map((entry) => entry.slice(2).trim()).filter((name) => name === 'a.png' || name === 'b')
    assert.deepEqual(
      mediaReferences(text).filter((name) => name === 'a.png' || name === 'b'),
      [
        ...names(expected.filter((entry) => entry.startsWith('s:'))),
        ...names(expected.filter((entry) => entry.startsWith('u:'))),
      ],
      text,
    )
    // The stylesheet rewrite replaces exactly the reference pattern's matches.
    const cssMedia = (name: string) => (name === 'a.png' ? 'A' : '')
    const expectedCss = text.replace(URL_REF, (all, a?: string, b?: string, c?: string) => {
      const name = mediaName(a ?? b ?? c ?? '')
      return name === null ? all : `url("${cssMedia(name)}")`
    })
    const doc = cardDocument({ ...basic, css: text }, '', cssMedia, {
      mediaBase: 'https://hub.test/m/',
      title: 't',
      scriptHash: HASH,
      labels: FR,
    })
    const css = doc.slice(doc.indexOf('<style>') + 7, doc.lastIndexOf('</style>'))
    assert.equal(css, expectedCss, text)
  }
})

void test('preview: adversarial inputs render in linear time', () => {
  const sizes = [MAX_PREVIEW_TEXT_CHARS, 200_000]
  // A quadratic rendering of 200 000 characters takes minutes; a linear one, milliseconds. The best
  // of 3 under one second catches the first and leaves room for a slow CI runner (218 ms seen).
  const time = (label: string, run: () => unknown) => {
    let best = Infinity
    for (let attempt = 0; attempt < 3; attempt++) {
      const start = performance.now()
      run()
      best = Math.min(best, performance.now() - start)
    }
    assert.ok(best < 1000, `${label}: ${best.toFixed(0)} ms`)
  }
  for (const size of sizes) {
    const repeat = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    const clozeText = repeat('{{c1::')
    time(`{{c1:: x ${size}`, () =>
      renderCard(cloze, note({ Text: clozeText, Extra: '' }, 'cloze'), 0, 'back', media),
    )
    time(`{{ x ${size}`, () =>
      renderCard(
        { ...basic, templates: [{ name: 'c', front: repeat('{{'), back: repeat('{{') }] },
        note({ Front: 'a' }),
        0,
        'back',
        media,
      ),
    )
    for (const unit of ['url(', '[sound:', 'src=', 'src="', 'url("', "url('"]) {
      const text = repeat(unit)
      time(`${unit} x ${size} (references)`, () => mediaReferences(text))
      time(`${unit} x ${size} (render)`, () =>
        renderCard(basic, note({ Front: text }), 0, 'front', media),
      )
      time(`${unit} x ${size} (stylesheet)`, () =>
        cardDocument({ ...basic, css: text }, '', media, {
          mediaBase: 'https://h/',
          title: 't',
          scriptHash: HASH,
          labels: FR,
        }),
      )
    }
    for (const unit of [
      '<img ',
      '<img alt="',
      '<video>',
      '<audio src=x>',
      '<source ',
      '<video><source src="',
      '<video></video',
      '<video><source title="</video>">',
      '<audio><img ',
    ]) {
      const text = repeat(unit)
      time(`${unit} x ${size} (placeholders)`, () => placeholdExternalMedia(text, M, FR))
    }
  }
})

void test('preview: texts longer than the cap are left out of a preview', () => {
  assert.equal(MAX_PREVIEW_TEXT_CHARS, 20_000)
})

void test('icon: the visitor’s edition, otherwise the first by code (catalogue and deck page)', async () => {
  const { deps } = fakeStore({ 'alice/verbs': { id: 1, status: 'approved', customerId: 7 } })
  const base = { ...deps.store }
  deps.store.search = async (input) => {
    const found = await base.search(input)
    return {
      ...found,
      decks: found.decks.map((deck) => ({
        ...deck,
        editions: [
          {
            code: 'de',
            name: 'Verben',
            description: null,
            icon: '🇩🇪',
            languages: ['de'],
            notes: 3,
          },
          { code: 'en', name: 'Verbs', description: null, icon: null, languages: ['en'], notes: 4 },
        ],
      })),
    }
  }
  // A French visitor, no French edition: the first by code (de) gives name and icon.
  const cards = await catalogue(deps, {
    q: undefined,
    lang: undefined,
    page: undefined,
    locale: 'fr',
  })
  assert.equal(present(cards.decks[0]).icon, '🇩🇪')
  assert.equal(present(cards.decks[0]).name, 'Verben')
  deps.store.editions = async () => [
    edition('en', ['en'], { icon: '📘' }),
    edition('de', ['de'], { icon: '🇩🇪' }),
  ]
  const page = await deckPage(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: undefined,
    locale: 'fr',
    viewer: async () => null,
  })
  assert.equal(page.kind, 'found')
  assert.equal(page.edition.icon, '🇩🇪')
  assert.equal(page.icon, '🇩🇪')
  // Choosing another edition keeps the deck's own icon (the default edition's).
  const en = await deckPage(deps, {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'en',
    locale: 'fr',
    viewer: async () => null,
  })
  assert.equal(en.kind === 'found' && en.edition.icon, '📘')
  assert.equal(en.kind === 'found' && en.icon, '🇩🇪')
})

void test("previewFrameHeight: the hub's message, clamped to 160–1200; anything else ignored", () => {
  const message = (height: unknown, type: unknown = PREVIEW_HEIGHT_MESSAGE) => ({ type, height })
  assert.equal(previewFrameHeight(message(500)), 500)
  assert.equal(previewFrameHeight(message(500.2)), 501)
  assert.equal(previewFrameHeight(message(50)), 160)
  assert.equal(previewFrameHeight(message(5000)), 1200)
  for (const height of ['900', Number.NaN, Number.POSITIVE_INFINITY, 0, -3]) {
    assert.equal(previewFrameHeight(message(height)), null, String(height))
  }
  assert.equal(previewFrameHeight(message(500, 'other')), null)
  assert.equal(previewFrameHeight(null), null)
  assert.equal(previewFrameHeight('engrami-preview-height'), null)
})
