import { servePath } from '../domain/serving'
import type { CatalogueDeps, PreviewLabels, PreviewResult } from './catalogue'
import type { SuggestedCard } from './card-suggestions'

/**
 * One side of a note picked by its guid (`/preview/<handle>/<deck-id>/<edition>/note/<guid>/<side>`,
 * the suggestion page), as the same sandboxed document and policy the carousel's notes get: the
 * same renderer, the same media path. The note and its notetype come from the note index; the
 * media are the edition's, by name (a name the edition does not have is a 404 of the media route,
 * and the document's policy allows nothing else).
 */
export function previewNoteCard(
  deps: Pick<CatalogueDeps, 'origin' | 'renderCard'>,
  card: SuggestedCard,
  input: {
    handle: string
    deckId: string
    edition: string
    side: 'front' | 'back'
    labels: PreviewLabels
  },
): PreviewResult {
  const origin = deps.origin.replace(/\/+$/, '')
  const { html, csp } = deps.renderCard({
    notetype: card.notetype,
    note: card.note,
    side: input.side,
    media: (name) =>
      name === ''
        ? ''
        : `${origin}${servePath(input.handle, input.deckId, input.edition, 'media', name)}`,
    mediaBase: `${origin}${servePath(input.handle, input.deckId, input.edition, 'media')}/`,
    title: card.notetype.name,
    labels: input.labels,
  })
  return { kind: 'card', html, csp, public: true }
}
