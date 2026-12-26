import { fail, ok, type Result } from './result'
import { foldSearch } from './search'

/** A tag's identity: lower-case words joined by single hyphens, 2 to 40 characters. */
export type TagSlug = string & { readonly __brand: 'TagSlug' }
export type TagError = 'too_short' | 'too_long' | 'invalid' | 'too_few' | 'too_many'

export const MIN_AUTHOR_TAGS = 1
export const MAX_AUTHOR_TAGS = 5
export const MAX_SHOWN_TAGS = 10
export const MAX_PROPOSALS_PER_DECK = 3
/** Distinct followers who must propose a community tag for it to show without the author. */
export const AUTO_SHOW_THRESHOLD = 3

const MIN_SLUG_LENGTH = 2
const MAX_SLUG_LENGTH = 40
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** `JLPT N5` -> `jlpt-n5`: folded, accents stripped, runs of non-alphanumerics become one hyphen. */
export function tagSlug(label: string): Result<TagSlug, 'too_short' | 'too_long' | 'invalid'> {
  const slug = foldSearch(label)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!SLUG_PATTERN.test(slug)) return fail('invalid')
  if (slug.length < MIN_SLUG_LENGTH) return fail('too_short')
  if (slug.length > MAX_SLUG_LENGTH) return fail('too_long')
  return ok(slug as TagSlug)
}

/** The author's tags at creation: 1 to 5 distinct slugs, in the order given. */
export function validateAuthorTags(labels: readonly string[]): Result<TagSlug[], TagError> {
  const slugs: TagSlug[] = []
  for (const label of labels) {
    const slug = tagSlug(label)
    if (!slug.ok) return fail(slug.error)
    if (!slugs.includes(slug.value)) slugs.push(slug.value)
  }
  if (slugs.length < MIN_AUTHOR_TAGS) return fail('too_few')
  if (slugs.length > MAX_AUTHOR_TAGS) return fail('too_many')
  return ok(slugs)
}

/**
 * What a community tag does now: `show` it, `wait` for more proposers (or a free slot),
 * or `refuse` it (blocked by the author, or the proposer is banned).
 */
export function proposalOutcome(input: {
  proposers: number
  blocked: boolean
  banned: boolean
  shownCount: number
  alreadyShown: boolean
}): 'show' | 'wait' | 'refuse' {
  if (input.banned || input.blocked) return 'refuse'
  if (input.alreadyShown) return 'show'
  if (input.proposers < AUTO_SHOW_THRESHOLD) return 'wait'
  return input.shownCount >= MAX_SHOWN_TAGS ? 'wait' : 'show'
}
