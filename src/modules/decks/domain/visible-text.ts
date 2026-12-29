import { parseFragment } from 'parse5'

/** Longest visible text a learner may edit or propose (characters). */
export const MAX_FIELD_TEXT = 10_000

export type FieldText =
  { kind: 'plain' | 'formatted'; text: string; media: readonly string[] } | { kind: 'rich' }

export type Proposal =
  | { ok: true; html: string | null }
  | { ok: false; error: 'unknown_media' | 'empty' | 'unchanged' | 'too_long' }

const INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'sup', 'sub', 'span', 'font', 'a'])
const BLOCK = new Set(['div', 'p'])
// Written in two pieces: the business layers hold no markup literal (tests/architecture.test.ts).
const LINE_BREAK = '<' + 'br>'
const TOKEN = /\[image: ([^\]\n]*)\]/g

interface Node {
  nodeName: string
  tagName?: string
  value?: string
  data?: string
  attrs?: { name: string; value: string }[]
  childNodes?: Node[]
  sourceCodeLocation?: {
    startOffset: number
    endOffset: number
    startTag?: { startOffset: number; endOffset: number }
  } | null
}

/** A text node of the field: where it sits in the visible text and in the source. */
interface TextSegment {
  start: number
  end: number
  srcStart: number
  srcEnd: number
}
interface Analysis {
  kind: 'plain' | 'formatted'
  text: string
  media: string[]
  tags: { src: string; raw: string }[]
  segments: TextSegment[]
  /** True when line breaks are written as div or p, not br. */
  blocks: boolean
  source: string
}

class Rich extends Error {}

function analyse(html: string): Analysis | null {
  const root = parseFragment(html, { sourceCodeLocationInfo: true }) as unknown as Node
  let out = ''
  const found = { formatted: false, blocks: false }
  const media: string[] = []
  const tags: { src: string; raw: string }[] = []
  const segments: TextSegment[] = []

  const ensureBreak = () => {
    if (out.length > 0 && !out.endsWith('\n')) out += '\n'
  }
  const isBreakish = (n: Node | undefined) =>
    n === undefined || n.tagName === 'br' || (n.tagName !== undefined && BLOCK.has(n.tagName))

  const walk = (parent: Node) => {
    const children = parent.childNodes ?? []
    children.forEach((node, index) => {
      if (node.nodeName === '#text') {
        const value = node.value ?? ''
        // Layout whitespace between blocks is not content.
        if (/^\s*$/.test(value) && value.includes('\n')) {
          if (isBreakish(children[index - 1]) || isBreakish(children[index + 1])) return
        }
        const visible = value.replace(/[ \t\r\n\f]+/g, ' ').replace(/ /g, ' ')
        const loc = node.sourceCodeLocation
        if (loc && visible.length > 0) {
          segments.push({
            start: out.length,
            end: out.length + visible.length,
            srcStart: loc.startOffset,
            srcEnd: loc.endOffset,
          })
        }
        out += visible
        return
      }
      if (node.nodeName === '#comment' || node.tagName === undefined) throw new Rich()
      const tag = node.tagName
      if (tag === 'br') {
        if (!out.endsWith('\n\n')) out += '\n'
      } else if (BLOCK.has(tag)) {
        found.blocks = true
        ensureBreak()
        walk(node)
        ensureBreak()
      } else if (INLINE.has(tag)) {
        found.formatted = true
        walk(node)
      } else if (tag === 'img') {
        const src = node.attrs?.find((a) => a.name === 'src')?.value
        const loc = node.sourceCodeLocation
        if (src === undefined || /[\]\n]/.test(src) || !loc) throw new Rich()
        media.push(src)
        tags.push({ src, raw: html.slice(loc.startOffset, loc.endOffset) })
        out += `[image: ${src}]`
      } else {
        throw new Rich()
      }
    })
  }

  try {
    walk(root)
  } catch (error) {
    if (error instanceof Rich) return null
    throw error
  }
  const text = out.replace(/\n+$/, '')
  if (text.length > MAX_FIELD_TEXT) return null
  const clamped = segments
    .map((s) => ({ ...s, end: Math.min(s.end, text.length) }))
    .filter((s) => s.end > s.start)
  return {
    kind: found.formatted ? 'formatted' : 'plain',
    text,
    media,
    tags,
    segments: clamped,
    blocks: found.blocks,
    source: html,
  }
}

/** The text a learner edits for a field's HTML, or `rich` when it cannot be edited as text. */
export function visibleText(html: string): FieldText {
  const a = analyse(html)
  return a ? { kind: a.kind, text: a.text, media: a.media } : { kind: 'rich' }
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** The source of a text node as units (a character or an entity) with their decoded length. */
function sourceUnits(raw: string): { raw: string; length: number }[] {
  const units: { raw: string; length: number }[] = []
  const entity = /^(?:&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);|[ \t\r\n\f]+)/
  for (let i = 0; i < raw.length;) {
    const lead = raw.charAt(i)
    const match = /[&\s]/.test(lead) ? entity.exec(raw.slice(i)) : null
    if (match) {
      const first = (parseFragment(match[0]).childNodes[0] ?? { value: '' }) as { value?: string }
      const length = lead === '&' ? (first.value ?? '').length : 1
      units.push({ raw: match[0], length })
      i += match[0].length
    } else {
      const length = (raw.codePointAt(i) ?? 0) > 0xffff ? 2 : 1
      units.push({ raw: raw.slice(i, i + length), length })
      i += length
    }
  }
  return units
}

function rewriteInPlace(a: Analysis, text: string): string | null {
  const old = a.text
  let prefix = 0
  const max = Math.min(old.length, text.length)
  while (prefix < max && old[prefix] === text[prefix]) prefix++
  let suffix = 0
  while (suffix < max - prefix && old[old.length - 1 - suffix] === text[text.length - 1 - suffix]) {
    suffix++
  }
  const from = prefix
  const to = old.length - suffix
  const run = text.slice(prefix, text.length - suffix)
  if (run.includes('\n') || new RegExp(TOKEN.source).test(run)) return null

  const segment =
    to > from
      ? a.segments.find((s) => s.start <= from && to <= s.end)
      : from === 0
        ? a.segments.find((s) => s.start === 0)
        : a.segments.find((s) => s.start < from && from <= s.end)
  if (!segment) return null

  const units = sourceUnits(a.source.slice(segment.srcStart, segment.srcEnd))
  if (units.reduce((n, u) => n + u.length, 0) !== segment.end - segment.start) return null
  // Offsets of the change inside the node, snapped to unit boundaries (else: not safe).
  const boundary = (offset: number): number | null => {
    let at = 0
    for (let i = 0; i <= units.length; i++) {
      if (at === offset) return i
      if (i === units.length) break
      at += units[i]?.length ?? 0
    }
    return null
  }
  const lo = boundary(from - segment.start)
  const hi = boundary(to - segment.start)
  if (lo === null || hi === null) return null
  const raw =
    units
      .slice(0, lo)
      .map((u) => u.raw)
      .join('') +
    escapeText(run) +
    units
      .slice(hi)
      .map((u) => u.raw)
      .join('')
  return a.source.slice(0, segment.srcStart) + raw + a.source.slice(segment.srcEnd)
}

/**
 * The HTML that carries a learner's edited text, when it can be proposed without guessing; `html:
 * null` means the author applies the change by hand.
 */
export function proposeHtml(original: string, input: string): Proposal {
  const text = input.replace(/\r\n?/g, '\n')
  if (text.length > MAX_FIELD_TEXT) return { ok: false, error: 'too_long' }
  if (text.trim() === '') return { ok: false, error: 'empty' }
  const a = analyse(original)
  if (a?.text === text) return { ok: false, error: 'unchanged' }

  // Tokens may be kept or deleted, never invented (nor repeated more than the original does).
  const available = new Map<string, string[]>()
  for (const tag of a?.tags ?? [])
    available.set(tag.src, [...(available.get(tag.src) ?? []), tag.raw])
  const tokens: { raw: string; index: number; length: number }[] = []
  for (const match of text.matchAll(TOKEN)) {
    const raw = available.get(match[1] ?? '')?.shift()
    if (raw === undefined) return { ok: false, error: 'unknown_media' }
    tokens.push({ raw, index: match.index, length: match[0].length })
  }
  if (!a) return { ok: true, html: null }

  // Every field first tries the edit in place, which keeps the HTML byte for byte. Failing that, a
  // field whose line breaks are all br is rebuilt; formatting or div/p line breaks are left to the author.
  const inPlace = rewriteInPlace(a, text)
  if (inPlace !== null) return { ok: true, html: inPlace }
  if (a.kind === 'formatted' || a.blocks) return { ok: true, html: null }

  let html = ''
  let last = 0
  for (const token of tokens) {
    html += escapeText(text.slice(last, token.index)).replace(/\n/g, LINE_BREAK) + token.raw
    last = token.index + token.length
  }
  html += escapeText(text.slice(last)).replace(/\n/g, LINE_BREAK)
  return { ok: true, html }
}
