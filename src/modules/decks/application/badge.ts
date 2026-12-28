import type { BadgeState } from '../domain/badge'
import { validateDeckId, validateHandle } from '../domain/handle'
import type { CatalogueStore } from './catalogue'

/**
 * What the badge of `handle`'s deck `deckId` says: its followers once it is approved (the count
 * the catalogue's cards show), neutral for any other deck, pending, hidden or unknown, so the
 * badge never tells more than the catalogue does. An address that is not a handle and a deck id
 * reads nothing.
 */
export async function deckBadge(
  store: Pick<CatalogueStore, 'deck' | 'followers'>,
  handle: string,
  deckId: string,
): Promise<BadgeState> {
  const validHandle = validateHandle(handle)
  if (!validHandle.ok || validHandle.value !== handle || !validateDeckId(deckId).ok)
    return { kind: 'neutral' }
  const deck = await store.deck(handle, deckId)
  if (deck?.status !== 'approved') return { kind: 'neutral' }
  return { kind: 'deck', followers: await store.followers(deck.id) }
}
