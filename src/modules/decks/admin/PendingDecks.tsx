import type { Payload } from 'payload'
import { isAdminCollectionUser } from '@/core/payload/access'
import { deckPagePath } from '../paths'
import { reviewSource } from '../application/review'
import { versionLabel } from '../ui/format'
import { websiteURL } from '../ui/source-links'
import { pendingDecks, servePath } from '../server'
import { ReviewList } from './ReviewList'

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
})

/**
 * Dashboard panel: the decks awaiting review (only once they received a version), each with what a
 * reviewer needs (editions, notes, version and verified source, description, website, a link to the deck page and its
 * card preview, which administrators may see while it is pending), "Valider" and "Masquer".
 * The actions call `POST /api/decks/:id/approve|hide`, which only a verified administrator passes.
 */
export async function PendingDecks({ payload, user }: { payload: Payload; user?: unknown }) {
  if (!isAdminCollectionUser(user)) return null
  const decks = await pendingDecks(payload)
  return (
    <section
      aria-labelledby="pending-decks-title"
      style={{
        margin: '0 0 calc(var(--base) * 2)',
        padding: 'var(--base)',
        border: '1px solid var(--theme-elevation-150)',
        borderRadius: 4,
      }}
    >
      <h2 id="pending-decks-title" style={{ marginTop: 0 }}>
        Decks en attente de validation
      </h2>
      <ReviewList
        decks={decks.map((deck) => {
          const first = deck.editions[0]
          return {
            id: deck.id,
            name: `${deck.handle}/${deck.deckId}`,
            title: [first?.icon, first?.name].filter(Boolean).join(' '),
            createdAt: dateFormat.format(deck.createdAt),
            index: servePath(deck.handle, deck.deckId, 'index.json'),
            page: deckPagePath('fr', deck.handle, deck.deckId),
            description: first?.description ?? null,
            homepage: websiteURL(first?.homepage ?? null)?.href ?? null,
            editions: deck.editions.map((edition) => ({
              code: edition.code,
              notes: edition.notes,
              version: versionLabel('fr', edition.version),
              source: reviewSource(edition.source),
            })),
          }
        })}
      />
    </section>
  )
}
