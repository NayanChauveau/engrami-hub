import { parseFragment } from 'parse5'
import { toNotetype, type Notetype } from './preview'
import { foldSearch } from './search'
import { visibleText } from './visible-text'

/** A note of an edition's latest version, as the suggestion page's search finds it. */
export interface IndexedNote {
  guid: string
  notetype: string
  /**
   * The first field's visible text (not folded), cut to `LABEL_LENGTH` characters. Stored, no longer
   * shown: a result reads as its card (`cardLabel`), since a deck's first field is often an id.
   */
  label: string
  /**
   * The note's fields in the notetype's order: `text` folded for the search (domain/search.ts),
   * `html` as stored in deck.json (what a suggestion is compared with).
   */
  fields: readonly { name: string; text: string; html: string }[]
}

/** Longest label kept for a note (characters, never cutting a code point). */
export const LABEL_LENGTH = 80

interface Node {
  nodeName: string
  tagName?: string
  value?: string
  childNodes?: Node[]
  content?: Node
}

const INLINE = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'sup',
  'sub',
  'span',
  'font',
  'a',
  'small',
  'big',
  'mark',
  'code',
  'abbr',
  'cite',
  'q',
  'ruby',
  'rt',
  'rp',
])
const SKIPPED = new Set(['script', 'style', 'template'])

/**
 * The text of a field the learner cannot edit as text (visibleText says `rich`): the text content
 * of its HTML, with whitespace collapsed. Elements that are not inline (table cells, lists…)
 * separate words; scripts and styles are left out.
 */
export function searchableText(html: string): string {
  let out = ''
  const walk = (node: Node): void => {
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === '#text') out += child.value ?? ''
      else if (child.tagName !== undefined && !SKIPPED.has(child.tagName)) {
        const inline = INLINE.has(child.tagName)
        if (!inline) out += ' '
        walk(child)
        if (!inline) out += ' '
      }
    }
  }
  walk(parseFragment(html))
  return out.replace(/\s+/g, ' ').trim()
}

const get = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
/**
 * Text as the index stores it: control characters (NUL included, which PostgreSQL refuses) become
 * spaces and a lone surrogate becomes U+FFFD. The only cleaning of indexed text: two keys equal
 * once cleaned are one row, so the domain and the store must clean alike.
 */
export const cleanIndexText = (text: string): string =>
  text.replace(/[\u0000-\u001f\u007f]/g, ' ').toWellFormed()
const IMAGE_TOKEN = /\[image: [^\]\n]*\]/g

/** The text of one field for the search: its visible text, or its searchable text when rich. */
function fieldTexts(html: string): { shown: string; searched: string } {
  const field = visibleText(html)
  if (field.kind === 'rich') {
    const text = searchableText(html)
    return { shown: text, searched: text }
  }
  return { shown: field.text, searched: field.text.replace(IMAGE_TOKEN, ' ').trim() }
}

const cut = (text: string): string => Array.from(text).slice(0, LABEL_LENGTH).join('')

/**
 * The notes of a deck.json for the search: every note with a guid, its fields in the order of its
 * notetype (the fields a notetype does not list come after, in the note's order).
 */
export function noteIndexOf(deckJson: unknown): IndexedNote[] {
  const order = new Map<string, string[]>()
  for (const notetype of list(get(deckJson, 'notetypes'))) {
    const id = get(notetype, 'id')
    if (typeof id === 'string')
      order.set(
        id,
        list(get(notetype, 'fields')).filter((name): name is string => typeof name === 'string'),
      )
  }
  const notes: IndexedNote[] = []
  const seen = new Set<string>()
  for (const note of list(get(deckJson, 'notes'))) {
    const rawGuid = get(note, 'guid')
    // The guid as stored: two that clean to the same text are one row, the first wins.
    const guid = typeof rawGuid === 'string' ? cleanIndexText(rawGuid) : null
    const notetype = get(note, 'notetype')
    const values = get(note, 'fields')
    if (guid === null || guid === '' || seen.has(guid) || typeof notetype !== 'string') continue
    if (typeof values !== 'object' || values === null || Array.isArray(values)) continue
    const names = order.get(notetype) ?? []
    const present = [
      ...names.filter((name) => typeof Reflect.get(values, name) === 'string'),
      ...Object.keys(values).filter(
        (name) => !names.includes(name) && typeof Reflect.get(values, name) === 'string',
      ),
    ]
    const texts = present.map((name) => ({
      name,
      html: String(Reflect.get(values, name)),
      ...fieldTexts(String(Reflect.get(values, name))),
    }))
    seen.add(guid)
    notes.push({
      guid,
      notetype,
      label: cut(texts[0]?.shown ?? ''),
      fields: texts.map(({ name, searched, html }) => ({
        name,
        text: foldSearch(searched),
        html,
      })),
    })
  }
  return notes
}

/**
 * The notetypes the indexed notes use, as the card preview reads them (domain/preview.ts), in the
 * order they are first used; a notetype deck.json does not define, or that is malformed, is left out.
 */
export function notetypesOf(deckJson: unknown, notes: readonly IndexedNote[]): Notetype[] {
  const raw = new Map<string, unknown>()
  for (const notetype of list(get(deckJson, 'notetypes'))) {
    const id = get(notetype, 'id')
    if (typeof id === 'string') raw.set(id, notetype)
  }
  const used = [...new Set(notes.map((note) => note.notetype))]
  return used.flatMap((id) => {
    const notetype = toNotetype(raw.get(id))
    return notetype ? [notetype] : []
  })
}

/** Longest question or answer a search result shows (characters, never cutting a code point). */
export const CARD_LABEL_LENGTH = 120

/** Special names of Anki's templates: not fields. */
const SPECIAL = new Set(['FrontSide', 'Tags', 'Deck', 'Subdeck', 'Card', 'CardFlag', 'Type'])
/** Filters whose field the card does not show as text (a typing box, a link to a hint…). */
const HIDDEN_FILTERS = new Set(['type', 'hint', 'tts'])
const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g

interface FieldReference {
  name: string
  cloze: boolean
}

/**
 * The fields a card template shows, in the order it writes them: `{{Field}}` or `{{filter:Field}}`,
 * without the sections (`{{#Field}}`, `{{^Field}}`, `{{/Field}}`), the special names and the fields
 * a filter hides.
 */
export function shownFields(template: string): FieldReference[] {
  const found: FieldReference[] = []
  for (const [, raw = ''] of template.matchAll(/\{\{([^{}]+)\}\}/g)) {
    const tag = raw.trim()
    if (/^[#^/!]/.test(tag)) continue
    const parts = tag.split(':').map((part) => part.trim())
    const name = parts.pop() ?? ''
    if (name === '' || SPECIAL.has(name) || parts.some((filter) => HIDDEN_FILTERS.has(filter)))
      continue
    found.push({ name, cloze: parts.includes('cloze') })
  }
  return found
}

/** A cloze field as its first card shows it: the lowest number blanked, `[…]` or its hint. */
function firstCloze(text: string): string {
  const numbers = [...text.matchAll(CLOZE)].map((match) => Number(match[1]))
  if (numbers.length === 0) return text
  const first = Math.min(...numbers)
  return text.replace(CLOZE, (_match, number: string, answer: string, hint?: string) =>
    Number(number) === first ? `[${hint?.trim() || '…'}]` : answer,
  )
}

/** The text a result shows for a field: its visible text without image tokens, on one line. */
function labelText(html: string, cloze: boolean): string {
  const text = fieldTexts(html).searched.replace(/\s+/g, ' ').trim()
  return cloze ? firstCloze(text) : text
}

const cutLabel = (text: string): string => {
  const chars = Array.from(text)
  return chars.length <= CARD_LABEL_LENGTH
    ? text
    : `${chars
        .slice(0, CARD_LABEL_LENGTH - 1)
        .join('')
        .trimEnd()}…`
}

/** Field names that say « this is the answer », compared without case. */
const ANSWER_NAMES = new Set(['answer', 'back', 'réponse', 'reponse', 'verso'])
/** Field names of a source or a credit, compared without case: never shown as the answer. */
const CREDIT_NAMES = new Set([
  'source',
  'sources',
  'credit',
  'credits',
  'crédit',
  'crédits',
  'attribution',
  'copyright',
])
/** Text of a source or a credit (a map's « Cartographie : … · ODbL 1.0 »): never the answer. */
const CREDIT_TEXT = /^(?:©|\(c\)|(?:cartographie|sources?|cr[ée]dits?|attribution)\s*:)/i

/**
 * What a search result shows of a note, as its first card reads in Anki: the question is the first
 * field the front shows that has text (the note's first field when none has, or when the notetype is
 * unknown). The answer, which tells apart the notes that ask the same thing (« Which river is
 * highlighted? »), is a field the front does not show: first one named like an answer (`Answer`,
 * `Back`, `Réponse`, `Verso`), else the first the back shows; never a source or a credit, by its
 * name or its text (a map's attribution), and empty rather than one.
 */
export function cardLabel(
  notetype: Pick<Notetype, 'templates'> | undefined,
  fields: readonly (readonly [string, string])[],
): { question: string; answer: string } {
  const values = new Map(fields)
  const template = notetype?.templates[0]
  const firstWithText = (refs: readonly FieldReference[], skipCredits = false): string => {
    for (const ref of refs) {
      const html = values.get(ref.name)
      if (html === undefined) continue
      if (skipCredits && CREDIT_NAMES.has(ref.name.trim().toLowerCase())) continue
      const text = labelText(html, ref.cloze)
      if (text !== '' && !(skipCredits && CREDIT_TEXT.test(text))) return text
    }
    return ''
  }
  const front = template ? shownFields(template.front) : []
  const frontNames = new Set(front.map((ref) => ref.name))
  const back = template ? shownFields(template.back).filter((ref) => !frontNames.has(ref.name)) : []
  const named = fields
    .filter(([name]) => ANSWER_NAMES.has(name.trim().toLowerCase()) && !frontNames.has(name))
    .map(([name]) => ({ name, cloze: back.some((ref) => ref.name === name && ref.cloze) }))
  const question = firstWithText(front) || labelText(fields[0]?.[1] ?? '', false)
  const answer = template ? firstWithText(named, true) || firstWithText(back, true) : ''
  return { question: cutLabel(question), answer: cutLabel(answer) }
}
