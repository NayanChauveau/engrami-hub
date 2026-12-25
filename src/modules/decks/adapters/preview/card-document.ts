import type { CardRenderer, MediaURL, PreviewLabels } from '../../application/catalogue'
import { PREVIEW_HEIGHT_SCRIPT } from '../../application/preview-height'
import {
  mediaName,
  soundReferences,
  unescapeHtml,
  urlReferences,
  type Note,
  type Notetype,
} from '../../domain/preview'

/**
 * Card previews: a "best effort" rendering of Anki's template syntax, not an exact copy of Anki.
 *
 * The output is the author's HTML and JavaScript, untrusted: it is only ever served as the
 * preview route's own document (previewCSP, sandboxed without allow-same-origin) and shown in a
 * sandboxed iframe, never inserted into a page of the site. Only the hub's own height script runs
 * there, pinned by its hash; the card's scripts stay blocked.
 */

export type { MediaURL, PreviewLabels }

/**
 * The directives a `<meta>` can carry: nothing but the edition's media files (`mediaBase` is
 * `<origin>/d/<handle>/<deck>/<edition>/media/`), inline styles, no base URL, no form target, and
 * one script: the hub's, by its hash (`scriptHash`, a CSP source without quotes).
 */
const directives = (mediaBase: string, scriptHash: string): string[] => [
  "default-src 'none'",
  `script-src '${scriptHash}'`,
  `img-src ${mediaBase}`,
  `media-src ${mediaBase}`,
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
]

/**
 * The preview response's policy: the brief's, tightened (media path instead of the whole origin,
 * `base-uri` and `form-action`, `frame-ancestors 'self'`), with the hub's script alone in a sandbox
 * without allow-same-origin.
 */
export const previewCSP = (mediaBase: string, scriptHash: string): string =>
  [...directives(mediaBase, scriptHash), 'sandbox allow-scripts', "frame-ancestors 'self'"].join(
    '; ',
  )

/** The same policy in the document itself, should the header ever be lost (no sandbox in a meta). */
export const previewMetaCSP = (mediaBase: string, scriptHash: string): string =>
  directives(mediaBase, scriptHash).join('; ')

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'tag'; name: string; filters: string[] }
  | { kind: 'section'; name: string; inverted: boolean; children: Node[] }

/**
 * The `{{…}}` tags of a template, as `/\{\{([\s\S]*?)\}\}/g` matches them (each `{{` closed by the
 * first `}}` after it), in linear time: that pattern rescanned the rest of the template from every
 * `{{` never closed.
 */
function templateTags(template: string): { start: number; end: number; body: string }[] {
  const tags: { start: number; end: number; body: string }[] = []
  let from = 0
  for (;;) {
    const start = template.indexOf('{{', from)
    if (start === -1) break
    const close = template.indexOf('}}', start + 2)
    if (close === -1) break
    tags.push({ start, end: close + 2, body: template.slice(start + 2, close) })
    from = close + 2
  }
  return tags
}

/** The template as a tree: unbalanced or stray closing tags are dropped, never an error. */
function parseTemplate(template: string): Node[] {
  const root: Node[] = []
  const stack: { name: string; inverted: boolean; children: Node[] }[] = []
  const current = () => stack.at(-1)?.children ?? root
  let last = 0
  for (const tag of templateTags(template)) {
    if (tag.start > last) current().push({ kind: 'text', text: template.slice(last, tag.start) })
    last = tag.end
    const body = tag.body.trim()
    const sigil = body[0]
    if (sigil === '#' || sigil === '^') {
      stack.push({ name: body.slice(1).trim(), inverted: sigil === '^', children: [] })
    } else if (sigil === '/') {
      const name = body.slice(1).trim()
      const at = stack.map((open) => open.name).lastIndexOf(name)
      if (at === -1) continue
      // Sections opened inside and never closed are closed with this one.
      while (stack.length > at) {
        const open = stack.pop()
        if (!open) break
        current().push({ kind: 'section', ...open })
      }
    } else {
      const parts = body.split(':').map((part) => part.trim())
      current().push({ kind: 'tag', name: parts.at(-1) ?? '', filters: parts.slice(0, -1) })
    }
  }
  if (last < template.length) current().push({ kind: 'text', text: template.slice(last) })
  // Sections never closed keep their content, as if closed at the end.
  while (stack.length) {
    const open = stack.pop()
    if (open) current().push({ kind: 'section', ...open })
  }
  return root
}

// Anki's emptiness rule: only whitespace, <br> and <div> tags.
const EMPTY = /^(?:\s|<\/?(?:br|div)\s?\/?>)*$/i
const isEmpty = (value: string) => EMPTY.test(value)

interface Deletion {
  start: number
  end: number
  number: number
  text: string
  hint: string | undefined
}

const isDigit = (code: number) => code >= 48 && code <= 57

/**
 * The cloze deletions of a field, as `/\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g` matches them,
 * in linear time (that pattern was cubic on a run of `{{c1::`): `{{c`, digits, `::`, then the first
 * `}}`; the hint is what follows the first `::` inside.
 */
function deletions(value: string): Deletion[] {
  const found: Deletion[] = []
  let from = 0
  for (;;) {
    const start = value.indexOf('{{c', from)
    if (start === -1) break
    let at = start + 3
    while (at < value.length && isDigit(value.charCodeAt(at))) at++
    if (at === start + 3 || !value.startsWith('::', at)) {
      from = start + 1
      continue
    }
    const close = value.indexOf('}}', at + 2)
    // No `}}` ahead: no later deletion can be closed either.
    if (close === -1) break
    const inner = value.slice(at + 2, close)
    const separator = inner.indexOf('::')
    found.push({
      start,
      end: close + 2,
      number: Number(value.slice(start + 3, at)),
      text: separator === -1 ? inner : inner.slice(0, separator),
      hint: separator === -1 ? undefined : inner.slice(separator + 2),
    })
    from = close + 2
  }
  return found
}

/** A text with each found span replaced. */
function replaceSpans<T extends { start: number; end: number }>(
  text: string,
  spans: T[],
  replace: (span: T) => string,
): string {
  let out = ''
  let last = 0
  for (const span of spans) {
    out += text.slice(last, span.start) + replace(span)
    last = span.end
  }
  return out + text.slice(last)
}

/** The lowest cloze number used in the fields, or 1. */
function firstCloze(note: Note): number {
  let lowest = Infinity
  for (const value of Object.values(note.fields))
    for (const deletion of deletions(value)) lowest = Math.min(lowest, deletion.number)
  return Number.isFinite(lowest) ? lowest : 1
}

/** One cloze field: the active deletion masked on the front, revealed on the back. */
function renderCloze(value: string, active: number, side: 'front' | 'back'): string {
  return replaceSpans(value, deletions(value), ({ number, text, hint }) => {
    if (number !== active) return text
    if (side === 'back') return `<span class="cloze">${text}</span>`
    return `<span class="cloze">[${hint ?? '...'}]</span>`
  })
}

interface Context {
  notetype: Notetype
  note: Note
  templateName: string
  side: 'front' | 'back'
  frontSide: string
  cloze: number
}

function fieldValue(name: string, context: Context): string {
  const { note, notetype } = context
  if (Object.hasOwn(note.fields, name)) return note.fields[name] ?? ''
  if (name === 'FrontSide') return context.side === 'back' ? context.frontSide : ''
  if (name === 'Tags') return note.tags.join(' ')
  if (name === 'Type') return notetype.name
  if (name === 'Card') return context.templateName
  return ''
}

function renderNodes(nodes: Node[], context: Context): string {
  let out = ''
  for (const node of nodes) {
    if (node.kind === 'text') out += node.text
    else if (node.kind === 'section') {
      const filled = !isEmpty(fieldValue(node.name, context))
      if (filled !== node.inverted) out += renderNodes(node.children, context)
    } else {
      const value = fieldValue(node.name, context)
      // Other filters (hint, text, furigana, tts…) are dropped: the field is shown as is.
      out += node.filters.includes('cloze')
        ? renderCloze(value, context.cloze, context.side)
        : value
    }
  }
  return out
}

const escapeAttribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** `src` attributes and `[sound:…]` tags pointed at the hub; unknown files dropped. */
function rewriteMedia(html: string, media: MediaURL): string {
  const withSources = html.replace(
    /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
    (all, a: string | undefined, b: string | undefined, c: string | undefined) => {
      const raw = a ?? b ?? c ?? ''
      const name = mediaName(raw)
      if (name === null) return all
      return `src="${escapeAttribute(media(name))}"`
    },
  )
  return replaceSpans(withSources, soundReferences(withSources), ({ raw }) => {
    const name = mediaName(raw)
    const url = name === null ? '' : media(name)
    return url ? `<audio controls src="${escapeAttribute(url)}"></audio>` : ''
  })
}

/** `url(…)` of a stylesheet pointed at the hub; an unknown file becomes `url("")`. */
function rewriteCssMedia(css: string, media: MediaURL): string {
  return replaceSpans(css, urlReferences(css), ({ start, end, raw }) => {
    const name = mediaName(raw)
    if (name === null) return css.slice(start, end)
    return `url("${media(name).replace(/["\\\n]/g, '')}")`
  })
}

/**
 * One side of the card of `templateIndex` for a note. Handles `{{Field}}`, `{{cloze:Field}}` (the
 * first deletion masked on the front, revealed on the back), `{{FrontSide}}`, `{{#Field}}…{{/Field}}`
 * and `{{^Field}}…{{/Field}}`; other filters are dropped. Field values are HTML, as in Anki, and
 * are not escaped. Media references are rewritten to `media`'s URLs.
 */
export function renderCard(
  notetype: Notetype,
  note: Note,
  templateIndex: number,
  side: 'front' | 'back',
  media: MediaURL,
): string {
  const template = notetype.templates[templateIndex]
  if (!template) return ''
  const base = {
    notetype,
    note,
    templateName: template.name,
    frontSide: '',
    cloze: firstCloze(note),
  }
  const front = renderNodes(parseTemplate(template.front), { ...base, side: 'front' })
  const html =
    side === 'front'
      ? front
      : renderNodes(parseTemplate(template.back), { ...base, side: 'back', frontSide: front })
  return rewriteMedia(html, media)
}

const escapeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/

/**
 * Whether a media reference (as written in an attribute) is a file of the edition: a whole URL
 * under `mediaBase`, nothing but a file name after it, as rewriteMedia writes them. Relative and
 * rooted paths, other origins, look-alike directories and `..` (normalised by `URL`) are not.
 */
function isInternal(value: string, mediaBase: string | null): boolean {
  if (mediaBase === null) return false
  let href: string
  try {
    href = new URL(unescapeHtml(value)).href
  } catch {
    return false
  }
  if (!href.startsWith(mediaBase)) return false
  const rest = href.slice(mediaBase.length)
  const cut = rest.search(/[?#]/)
  return !(cut === -1 ? rest : rest.slice(0, cut)).includes('/')
}

interface Attribute {
  name: string
  value: string
  /** From the separator before the name (so that dropping it leaves no gap) to the value's end. */
  start: number
  end: number
}

type MediaTag = 'img' | 'audio' | 'video' | 'source'

interface Tag {
  name: MediaTag
  start: number
  /** Just after the `>`; `-1` when no `>` closes it (it runs to the end of the text). */
  end: number
  attributes: Attribute[]
}

const isSpace = (c: string | undefined) =>
  c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r'

/**
 * The attributes of a tag from `from` (just after its name) to its `>`, read as HTML's tokenizer
 * reads them: a `>` inside a quoted value does not end the tag. `null` when nothing ends it.
 */
function readAttributes(
  html: string,
  from: number,
): { attributes: Attribute[]; end: number } | null {
  const attributes: Attribute[] = []
  let at = from
  for (;;) {
    const start = at
    while (isSpace(html[at]) || html[at] === '/') at++
    if (at >= html.length) return null
    if (html[at] === '>') return { attributes, end: at + 1 }
    const nameStart = at
    at++ // a leading `=` belongs to the name
    while (at < html.length && !isSpace(html[at]) && !'/>='.includes(html[at] ?? '')) at++
    const name = html.slice(nameStart, at).toLowerCase()
    let next = at
    while (isSpace(html[next])) next++
    let value = ''
    if (html[next] === '=') {
      next++
      while (isSpace(html[next])) next++
      const quote = html[next]
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, next + 1)
        if (close === -1) return null
        value = html.slice(next + 1, close)
        at = close + 1
      } else {
        const valueStart = next
        while (next < html.length && !isSpace(html[next]) && html[next] !== '>') next++
        value = html.slice(valueStart, next)
        at = next
      }
    }
    attributes.push({ name, value, start, end: at })
  }
}

const PLACEHOLDER_STYLE =
  'display:inline-block;box-sizing:border-box;max-width:100%;min-width:10em;margin:2px;padding:.75em 1em;border:1px dashed #9a98b0;border-radius:6px;background:#f6f6f9;color:#4a4960;font:13px/1.4 system-ui,sans-serif;text-align:center;vertical-align:middle'

/**
 * External images, sounds and videos of a card replaced by a placeholder, in the visitor's
 * language: the preview never loads them (previewCSP blocks them anyway; this says why they are
 * missing). The edition's media files, and an empty `src` (a file missing from the edition), are
 * kept. One pass over the text, in linear time.
 *
 * - `<img>`: `srcset` and `sizes` always dropped (publishing never lists the names they hold); a
 *   placeholder (with its alt text) when its `src` is external, or when it only has a `srcset`.
 * - `<audio>`, `<video>`: an external `poster` or `src` dropped, and each `<source>` of the element
 *   (up to its first `</audio` or `</video`) that is not internal; the whole element replaced by a
 *   placeholder when it named a source and no internal one is left.
 * - `<source>` elsewhere (`<picture>`): removed unless its `src` is internal.
 *
 * Best effort, on these tags only: matches inside other tags' attribute values, comments or
 * raw-text elements (`<script>`, `<style>`…) may be rewritten too, and `<track>` is not handled.
 * Nothing external loads either way: previewCSP blocks it.
 */
export function placeholdExternalMedia(
  html: string,
  mediaBase: string,
  labels: PreviewLabels,
): string {
  // Compared as `URL` writes it (lower-case host, no default port); unparsable: all external.
  const base = ((): string | null => {
    try {
      return new URL(mediaBase).href
    } catch {
      return null
    }
  })()
  const finder = /<(img|audio|video|source)(?=[\t\n\f\r />])/gi
  const closers = {
    audio: /<\/audio(?=[\t\n\f\r />])/gi,
    video: /<\/video(?=[\t\n\f\r />])/gi,
  }
  // The next closing tag of each kind: searched again only once the scan has passed it, never
  // once none lies ahead.
  const closes: Partial<Record<'audio' | 'video', number>> = {}
  const closeAt = (kind: 'audio' | 'video', from: number): number => {
    const known = closes[kind]
    if (known !== undefined && (known === -1 || known >= from)) return known
    const closer = closers[kind]
    closer.lastIndex = from
    const found = closer.exec(html)?.index ?? -1
    closes[kind] = found
    return found
  }
  const next = (from: number): Tag | null => {
    finder.lastIndex = from
    const match = finder.exec(html)
    if (!match) return null
    const name = (match[1] ?? '').toLowerCase() as MediaTag
    const read = readAttributes(html, match.index + 1 + name.length)
    return read
      ? { name, start: match.index, ...read }
      : { name, start: match.index, end: -1, attributes: [] }
  }
  const attribute = (tag: Tag, name: string) => tag.attributes.find((a) => a.name === name)
  const external = (a: Attribute | undefined) =>
    a !== undefined && unescapeHtml(a.value).trim() !== '' && !isInternal(a.value, base)
  const internal = (a: Attribute | undefined) => a !== undefined && isInternal(a.value, base)
  /** Whether the tag's `src` is a file of the edition, or empty (missing from the edition). */
  const kept = (tag: Tag) => {
    const src = attribute(tag, 'src')
    return src !== undefined && !external(src)
  }
  /** The tag without `srcset`, `sizes`, or an external `src` or `poster`. */
  const clean = (tag: Tag) => {
    let out = ''
    let last = tag.start
    for (const a of tag.attributes) {
      const drop =
        a.name === 'srcset' ||
        a.name === 'sizes' ||
        ((a.name === 'src' || a.name === 'poster') && external(a))
      if (!drop) continue
      out += html.slice(last, a.start)
      last = a.end
    }
    return out + html.slice(last, tag.end)
  }
  const placeholder = (kind: 'image' | 'audio' | 'video', alt = '') =>
    `<span lang="${escapeAttribute(labels.lang)}" data-engrami-placeholder="${kind}" style="${PLACEHOLDER_STYLE}">${alt ? `${escapeText(alt)}<br>` : ''}${escapeText(labels[kind])}</span>`
  const image = (tag: Tag) => {
    const src = attribute(tag, 'src')
    if (!external(src) && (internal(src) || !attribute(tag, 'srcset'))) return clean(tag)
    const alt = Array.from(unescapeHtml(attribute(tag, 'alt')?.value ?? '').trim())
    return placeholder('image', alt.slice(0, 200).join(''))
  }

  let out = ''
  let pos = 0
  for (;;) {
    const tag = next(pos)
    // No tag ahead, or one that nothing closes: no later tag can close either.
    if (!tag || tag.end === -1) break
    out += html.slice(pos, tag.start)
    pos = tag.end
    if (tag.name === 'img') {
      out += image(tag)
      continue
    }
    if (tag.name === 'source') {
      out += internal(attribute(tag, 'src')) ? clean(tag) : ''
      continue
    }
    const kind = tag.name
    let close = closeAt(kind, tag.end)
    let inner = ''
    let playable = kept(tag)
    // An element that names no source at all (no `src`, no `<source>`) is left as it is.
    let referenced = attribute(tag, 'src') !== undefined
    let at = tag.end
    while (close !== -1) {
      const child = next(at)
      if (!child || child.start >= close) break
      if (child.end === -1) {
        close = -1
        break
      }
      inner += html.slice(at, child.start)
      at = child.end
      if (child.name === 'img') inner += image(child)
      else if (child.name === 'source') {
        referenced = true
        if (internal(attribute(child, 'src'))) {
          inner += clean(child)
          playable = true
        }
      }
      // A media element inside another is fallback content: kept only without an external `src`.
      else inner += external(attribute(child, 'src')) ? '' : clean(child)
      // A `</video` inside the child's attributes does not close the element.
      if (child.end > close) close = closeAt(kind, child.end)
    }
    const keep = playable || !referenced
    const shown = keep ? clean(tag) : placeholder(kind)
    if (close === -1) {
      // No closing tag: the opening tag alone is replaced.
      out += shown + inner
      pos = at
      continue
    }
    const closeEnd = readAttributes(html, close + 2 + kind.length)?.end ?? html.length
    out += keep ? shown + inner + html.slice(at, closeEnd) : shown
    pos = closeEnd
  }
  return out + html.slice(pos)
}

/**
 * The preview route's document: the policy as the head's first element, the hub's height script
 * (before any card markup, so the card cannot shadow what it reads), the notetype's CSS (media
 * rewritten, `</style` escaped so it cannot close the element) and the rendered card. `lang` is
 * set only when it is a language tag.
 */
export function cardDocument(
  notetype: Notetype,
  html: string,
  media: MediaURL,
  options: {
    mediaBase: string
    lang?: string | undefined
    title: string
    scriptHash: string
    labels: PreviewLabels
  },
): string {
  const lang = options.lang && LANGUAGE_TAG.test(options.lang) ? ` lang="${options.lang}"` : ''
  const css = rewriteCssMedia(notetype.css, media).replace(
    /<\/style/gi,
    (tag) => `<\\${tag.slice(1)}`,
  )
  return [
    `<!doctype html><html${lang}><head>`,
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(previewMetaCSP(options.mediaBase, options.scriptHash))}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${escapeText(options.title)}</title>`,
    `<script>${PREVIEW_HEIGHT_SCRIPT}</script>`,
    `<style>${css}</style>`,
    `</head><body class="card">${placeholdExternalMedia(html, options.mediaBase, options.labels)}</body></html>`,
  ].join('')
}

/**
 * The card renderer of the catalogue (CatalogueDeps.renderCard): one side of a note as its own
 * document, and the policy it is served under, with the hub's height script pinned by `scriptHash`.
 */
export const cardRenderer =
  (scriptHash: string): CardRenderer =>
  (input) => ({
    html: cardDocument(
      input.notetype,
      renderCard(input.notetype, input.note, 0, input.side, input.media),
      input.media,
      {
        mediaBase: input.mediaBase,
        lang: input.lang,
        title: input.title,
        scriptHash,
        labels: input.labels,
      },
    ),
    csp: previewCSP(input.mediaBase, scriptHash),
  })
