import { parseFragment } from 'parse5'
import { toNotetype, type Notetype } from './preview'
import { foldSearch } from './search'
import { visibleText } from './visible-text'

/** A note of an edition's latest version, as the suggestion page's search finds it. */
export interface IndexedNote {
  guid: string
  notetype: string
  /** The first field's visible text (not folded), cut to `LABEL_LENGTH` characters: the result's title. */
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
