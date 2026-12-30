import { DecksError } from '../domain/errors'
import { validateDeckId, validateHandle } from '../domain/handle'
import type { Author, Deck, RecordId } from '../domain/model'
import { isPublishTokenFormat, isSessionTokenFormat, newPublishToken } from '../domain/token'
import type { Provenance } from '../domain/trusted-publishing'
import { MAX_DECKS_PER_AUTHOR } from '../domain/quotas'
import type { GithubLinksStore } from './github-links'
import type { DecksDeps, PublishSessionsStore } from './ports'
import { MAX_SHOWN_TAGS } from '../domain/tags'
import { resolveAuthorTags } from './tags'

export type { DecksDeps, DecksStore } from './ports'

/**
 * The customer's public handle, chosen once: it is part of every address of their decks. Choosing
 * the same handle again is a no-op; another one is refused.
 */
export async function chooseHandle(
  deps: DecksDeps,
  customerId: RecordId,
  handle: string,
): Promise<Author> {
  const valid = validateHandle(handle)
  if (!valid.ok)
    throw new DecksError(valid.error === 'reserved' ? 'reserved_handle' : 'invalid_handle')
  const existing = await deps.store.authorOfCustomer(customerId)
  if (existing) {
    if (existing.handle === valid.value) return existing
    throw new DecksError('handle_already_chosen')
  }
  return deps.store.createAuthor(customerId, valid.value)
}

async function ownDeck(deps: DecksDeps, customerId: RecordId, deckId: string): Promise<Deck> {
  const author = await deps.store.authorOfCustomer(customerId)
  const valid = validateDeckId(deckId)
  const deck = author && valid.ok ? await deps.store.deckOf(author.id, valid.value) : null
  if (!deck) throw new DecksError('not_found')
  return deck
}

/**
 * A new `pending` deck with its 1 to 5 author tags (`invalid_tags`, `tag_banned`), and no token:
 * the author links its repository to publish from GitHub, or creates a token on demand
 * (`regenerateToken`) to publish from elsewhere.
 */
export async function createDeck(
  deps: DecksDeps,
  customerId: RecordId,
  deckId: string,
  labels: readonly string[],
): Promise<{ deck: Deck }> {
  const author = await deps.store.authorOfCustomer(customerId)
  if (!author) throw new DecksError('no_handle')
  const valid = validateDeckId(deckId)
  if (!valid.ok) throw new DecksError('invalid_deck_id')
  if (await deps.store.deckOf(author.id, valid.value)) throw new DecksError('deck_exists')
  // Checked before the write: two concurrent creations may both pass at the limit (one extra).
  if ((await deps.store.decksOfAuthor(author.id)).length >= MAX_DECKS_PER_AUTHOR)
    throw new DecksError('deck_limit')
  // Before the deck exists, so that a bad tag leaves nothing behind.
  const tags = await resolveAuthorTags(deps.tags, labels)
  const deck = await deps.store.createDeck(author.id, valid.value, null)
  await deps.tags.setAuthorTags(deck.id, tags, MAX_SHOWN_TAGS)
  await deps.index.upsertDeck(deck.id)
  return { deck }
}

/**
 * A new token for one of the customer's decks, shown once (only its hash is stored); the previous
 * one, if any, stops working at once. « Create a token » is the same call on a deck without one.
 */
export async function regenerateToken(
  deps: DecksDeps,
  customerId: RecordId,
  deckId: string,
): Promise<string> {
  const deck = await ownDeck(deps, customerId, deckId)
  const { token, hash } = newPublishToken(deps.random, deps.hash)
  await deps.store.setTokenHash(deck.id, hash)
  return token
}

/** The deck keeps no valid token until the author regenerates one. */
export async function revokeToken(
  deps: DecksDeps,
  customerId: RecordId,
  deckId: string,
): Promise<void> {
  const deck = await ownDeck(deps, customerId, deckId)
  await deps.store.setTokenHash(deck.id, null)
}

/**
 * The deck of a deck token (`enk_`), whatever its status; null for anything else. A deck without a
 * token has no hash: an empty hash is never looked up, so it can never match one.
 */
async function deckOfDeckToken(deps: DecksDeps, token: string): Promise<Deck | null> {
  if (!isPublishTokenFormat(token)) return null
  const hash = deps.hash(token)
  if (typeof hash !== 'string' || hash === '') return null
  return deps.store.deckByTokenHash(hash)
}

/**
 * What the publish routes check a token against: the decks' own tokens, and the sessions of
 * verified publishing with the deck's link to its repository.
 */
export interface PublisherDeps extends DecksDeps {
  sessions: Pick<PublishSessionsStore, 'byTokenHash'>
  links: Pick<GithubLinksStore, 'forDeck'>
}

/**
 * The deck a publish token belongs to, whatever its status, without recording the use. A deck
 * token (`enk_`) has no `source`. A session token (`ens_`) gives its deck and the provenance of
 * its exchange, only while it is unexpired and unrevoked and while the deck is still linked, with
 * `publishing` on, to the repository the session was opened for (a relink to another repository
 * revokes the sessions; checked again here). A malformed token is refused without touching the
 * store; a revoked one has no hash to match. The lookups are equalities on the hash, so no token is
 * ever compared byte by byte. Every refusal is the same `null`: the caller cannot tell which check
 * failed.
 */
export async function findDeckByToken(
  deps: PublisherDeps,
  token: string,
): Promise<{ deck: Deck; source: Provenance | null } | null> {
  if (!isSessionTokenFormat(token)) {
    const deck = await deckOfDeckToken(deps, token)
    return deck && { deck, source: null }
  }
  const session = await deps.sessions.byTokenHash(deps.hash(token), deps.clock())
  if (!session) return null
  const deck = await deps.store.deckById(session.deck)
  if (!deck) return null
  const link = await deps.links.forDeck(deck.id)
  if (!link?.publishing || link.repositoryId !== session.source.repositoryId) return null
  return { deck, source: session.source }
}

/** Records that the deck's token was just used (shown to the author as its last use). */
export async function recordTokenUse(deps: DecksDeps, deck: Deck): Promise<Deck> {
  const at = deps.clock()
  await deps.store.touchToken(deck.id, at)
  return { ...deck, tokenLastUsedAt: at }
}

/**
 * The deck a deck token (`enk_`) belongs to, whatever its status (the caller refuses a hidden
 * deck), and records the use. The publish API looks up and records in two steps instead
 * (`findDeckByToken`, then `recordTokenUse` once the request passed the rate limit and the hidden
 * check), and accepts session tokens too.
 */
export async function deckForToken(deps: DecksDeps, token: string): Promise<Deck | null> {
  const deck = await deckOfDeckToken(deps, token)
  return deck && recordTokenUse(deps, deck)
}
