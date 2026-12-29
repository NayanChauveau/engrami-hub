import { isEditionCode } from './edition'
import { validateDeckId, validateHandle } from './handle'

/** `index.json`'s format, in the format's "Publishing layout". */
export const INDEX_FORMAT = 'engrami-index/1'

/** One line of `index.json`, copied from the `deck` object of the edition's latest deck.json. */
export interface IndexEntry {
  edition: string
  name: string
  language: string[]
  version: string
}

/** Compares strings by Unicode code point, as Python's `sorted` does (not by UTF-16 unit). */
function byCodePoint(a: string, b: string): number {
  const left = Array.from(a)
  const right = Array.from(b)
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const diff = (left[i]?.codePointAt(0) ?? 0) - (right[i]?.codePointAt(0) ?? 0)
    if (diff !== 0) return diff
  }
  return left.length - right.length
}

/**
 * The exact text of `<base>/index.json`: the editions sorted by code, written as the template's
 * `make_index.py` writes it (`json.dumps(…, ensure_ascii=False, indent=2) + "\n"`). The same
 * editions always give the same bytes, so their hash is a stable ETag.
 */
export function indexText(entries: readonly IndexEntry[]): string {
  const editions = [...entries]
    .sort((a, b) => byCodePoint(a.edition, b.edition))
    .map(({ edition, name, language, version }) => ({
      edition,
      name,
      language: [...language],
      version,
    }))
  return `${JSON.stringify({ format: INDEX_FORMAT, editions }, null, 2)}\n`
}

/** What a path below `/d/<handle>/<deck-id>/` names; its segments are already percent-decoded. */
export type ServeTarget =
  | { kind: 'index' }
  | { kind: 'deck'; edition: string }
  | { kind: 'media'; edition: string; filename: string }

/** A media file name as the format allows it: non-empty, not `.` or `..`, no `/` or `\`. */
const isMediaName = (name: string): boolean =>
  name.length > 0 && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\')

/** `index.json`, `<edition>/deck.json` or `<edition>/media/<file>`; anything else is `null`. */
export function parseServePath(segments: readonly string[]): ServeTarget | null {
  const [first, second, third, ...rest] = segments
  if (first === undefined || rest.length > 0) return null
  if (second === undefined) return first === 'index.json' ? { kind: 'index' } : null
  if (!isEditionCode(first)) return null
  if (third === undefined) return second === 'deck.json' ? { kind: 'deck', edition: first } : null
  return second === 'media' && isMediaName(third)
    ? { kind: 'media', edition: first, filename: third }
    : null
}

/** RFC 3986 percent-encoding of one path segment (also `!'()*`, as Python's `quote(…, safe='')`). */
export const encodeSegment = (segment: string): string =>
  encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )

/** The path of a served file: `servePath(handle, deckId, 'en', 'media', 'a b.png')`. */
export const servePath = (handle: string, deckId: string, ...rest: string[]): string =>
  ['', 'd', handle, deckId, ...rest].map(encodeSegment).join('/')

/** The address a learner pastes into the add-on for one edition: `<base>/<edition>/`. */
export const editionAddress = (
  origin: string,
  handle: string,
  deckId: string,
  edition: string,
): string => `${origin.replace(/\/+$/, '')}${servePath(handle, deckId, edition)}/`

/** What an edition's add-on address names. */
export interface EditionAddressParts {
  handle: string
  deckId: string
  edition: string
}

/** Longest address read back: well above the longest one `editionAddress` writes. */
const MAX_ADDRESS_LENGTH = 2048

const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/**
 * The reverse of `editionAddress`: the handle, deck id and edition of an address of this hub, or
 * `null`. The scheme and host are compared after URL normalisation (lowercase, default port), the
 * final `/` may be missing; another host, a query, a fragment, credentials, a path other than
 * `/d/<handle>/<deck-id>/<edition>/` or a segment that the hub never writes are all refused.
 */
export function parseEditionAddress(origin: string, address: unknown): EditionAddressParts | null {
  if (typeof address !== 'string' || address.length > MAX_ADDRESS_LENGTH) return null
  let url: URL
  let base: URL
  try {
    url = new URL(address)
    base = new URL(origin)
  } catch {
    return null
  }
  if (url.protocol !== base.protocol || url.host !== base.host) return null
  if (url.username || url.password || url.search || url.hash) return null
  if (address.includes('?') || address.includes('#')) return null
  const prefix = base.pathname.replace(/\/+$/, '')
  if (!url.pathname.startsWith(`${prefix}/d/`)) return null
  const match = /^\/d\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname.slice(prefix.length))
  if (!match) return null
  const handle = decodeSegment(match[1] ?? '')
  const deckId = decodeSegment(match[2] ?? '')
  const edition = decodeSegment(match[3] ?? '')
  if (handle === null || deckId === null || edition === null) return null
  const validHandle = validateHandle(handle)
  if (!validHandle.ok || validHandle.value !== handle) return null
  if (!validateDeckId(deckId).ok || !isEditionCode(edition)) return null
  return { handle, deckId, edition }
}

/** The public page of a deck: `/{locale}/d/<handle>/<deck-id>`. */
export const deckPagePath = (locale: string, handle: string, deckId: string): string =>
  `/${encodeSegment(locale)}${servePath(handle, deckId)}`

/**
 * The preview document of one side of a preview note, in the visitor's locale (its placeholders'
 * language): `/preview/<handle>/<deck-id>/<edition>/<n>/<side>?locale=<locale>`.
 */
export const previewPath = (
  handle: string,
  deckId: string,
  edition: string,
  index: number,
  side: 'front' | 'back',
  locale: string,
): string =>
  `${['', 'preview', handle, deckId, edition, String(index), side].map(encodeSegment).join('/')}?locale=${encodeURIComponent(locale)}`

/**
 * The preview document of one side of a note picked by its guid (the suggestion page), read from
 * the note index: `/preview/<handle>/<deck-id>/<edition>/note/<guid>/<side>?locale=<locale>`.
 */
export const previewNotePath = (
  handle: string,
  deckId: string,
  edition: string,
  guid: string,
  side: 'front' | 'back',
  locale: string,
): string =>
  `${['', 'preview', handle, deckId, edition, 'note', guid, side].map(encodeSegment).join('/')}?locale=${encodeURIComponent(locale)}`

/**
 * The decoded segments (handle, deck id, edition, `note`, guid, side) of a note preview address
 * `/preview/<handle>/<deck-id>/<edition>/note/<guid>/<side>`, or `null` for any other path. Each
 * segment is percent-decoded once.
 */
export function parsePreviewNotePath(pathname: string): string[] | null {
  const parts = pathname.split('/')
  if (parts[0] !== '' || parts[1] !== 'preview' || parts[5] !== 'note' || parts.length !== 8) {
    return null
  }
  try {
    return parts.slice(2).map((part) => decodeURIComponent(part))
  } catch {
    return null
  }
}
