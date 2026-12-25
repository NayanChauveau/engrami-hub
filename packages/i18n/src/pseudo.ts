/**
 * The pseudo-language: every text of the site accented and about 40 % longer, between brackets
 * (« Vendre » → « [Ṽėńḓŕė ~~~] »). Drawn from the translation files themselves, never written by
 * hand, it shows at a glance a text left in the code (still plain), a box too narrow for a longer
 * language (the padding overflows) and a cut text (its « ] » is missing). Test-only: textes()
 * (src/core/i18n/textes.ts) turns it on with NEXT_PUBLIC_PSEUDO_LANGUE=1, never in production.
 * Plain TypeScript, no import: the kit's package (packages/i18n), read by the site under
 * @packages/i18n and by an app as sources, never copied.
 */
const lower = 'ȧƀċḓėƒġħīĵķļḿńōṗʠŕśţūṽŵẋŷż'
const upper = 'ȦƁĊḒĖƑĠĦĪĴĶĻḾŃŌṖǪŔŚŢŪṼŴẊŶŻ'
const ligatures: Record<string, string> = { œ: 'ōė', Œ: 'ŌĖ', æ: 'ȧė', Æ: 'ȦĖ', ß: 'śś' }

/** A letter the pseudo-language never leaves: Latin, with or without its French accent. */
const RAW_LETTER = /[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]/

/** Kept as they are: placeholders, links, addresses, paths and a few non-words. */
const KEPT = /\{[^{}]*\}|%[sd]|https?:\/\/\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|&[a-z]+;/g

/** A path (« /artistes »): a code, never a text. */
const PATH = /^\/[\w\-/.]*$/

/** The share added to a text, in padding characters (« Vendre », 6 letters, gets 3). */
const GROWTH = 0.4
const PAD_GROUP = 4

function accent(text: string): string {
  let out = ''
  for (const char of text.normalize('NFD')) {
    const code = char.charCodeAt(0)
    if (code >= 0x300 && code <= 0x36f) continue // a French accent, replaced by ours
    if (char >= 'a' && char <= 'z') out += lower[code - 97] ?? char
    else if (char >= 'A' && char <= 'Z') out += upper[code - 65] ?? char
    else out += ligatures[char] ?? char
  }
  return out
}

function padding(letters: number): string {
  const length = Math.ceil(letters * GROWTH)
  const groups: string[] = []
  for (let left = length; left > 0; left -= PAD_GROUP)
    groups.push('~'.repeat(Math.min(PAD_GROUP, left)))
  return groups.join(' ')
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * One text in the pseudo-language. `kept` are values given to a text function (a name, an email):
 * left as they are inside the text. A text without a letter (« · », « € », « › ») is not changed.
 */
export function pseudoText(text: string, kept: readonly string[] = []): string {
  if (!RAW_LETTER.test(text) || PATH.test(text)) return text
  const values = kept.filter((value) => value.length > 1)
  const pattern = values.length
    ? new RegExp(`${values.map(escape).join('|')}|${KEPT.source}`, 'g')
    : KEPT
  let out = ''
  let letters = 0
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const plain = text.slice(last, match.index)
    letters += (plain.match(new RegExp(RAW_LETTER.source, 'g')) ?? []).length
    out += accent(plain) + match[0]
    last = match.index + match[0].length
  }
  const rest = text.slice(last)
  letters += (rest.match(new RegExp(RAW_LETTER.source, 'g')) ?? []).length
  out += accent(rest)
  if (letters === 0) return text
  // Spaces around the text stay outside the brackets: « Prix : » keeps its space before a value.
  const [, before = '', core = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(out) ?? []
  return `${before}[${core} ${padding(letters)}]${after}`
}

/** True when a text still holds a plain letter: left in the code, never through the translations. */
export const hasPlainLetters = (text: string): boolean => {
  const stripped = text.replace(new RegExp(KEPT.source, 'g'), '')
  return RAW_LETTER.test(stripped)
}

/**
 * Keys whose value is a code, not a text (the `value` of a choice, a path, a slug…): never changed,
 * as `Texts<T>` keeps `value` (mobile/src/lib/i18n.ts).
 */
const CODE_KEYS = new Set(['value', 'href', 'path', 'slug', 'url', 'id', 'key', 'icon', 'locale'])

const transformed = new WeakMap<object, unknown>()

/**
 * A whole tree of texts in the pseudo-language: strings, arrays, and text functions (their result,
 * with the values given to them kept). The same tree gives the same copy.
 */
export function pseudoTexts<T>(tree: T): T {
  return convert(tree, '') as T
}

function convert(value: unknown, key: string): unknown {
  // A code key holds a code (« value: 'sold' »), but may also name a group of texts (« href: { … } »).
  if (CODE_KEYS.has(key) && typeof value === 'string') return value
  if (typeof value === 'string') return pseudoText(value)
  if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown
    const wrapped = (...args: unknown[]) => {
      const result = fn(...args)
      const kept = args.filter((arg): arg is string => typeof arg === 'string')
      return typeof result === 'string' ? pseudoText(result, kept) : convert(result, '')
    }
    Object.defineProperty(wrapped, 'length', { value: fn.length })
    return wrapped
  }
  if (typeof value !== 'object' || value === null) return value
  // A React element, a date or a class instance is not a text tree.
  const prototype = Object.getPrototypeOf(value) as unknown
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value
  if ('$$typeof' in value) return value
  const known = transformed.get(value)
  if (known !== undefined) return known
  const out: unknown = Array.isArray(value)
    ? value.map((item) => convert(item, ''))
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v, k)]))
  transformed.set(value, out)
  return out
}
