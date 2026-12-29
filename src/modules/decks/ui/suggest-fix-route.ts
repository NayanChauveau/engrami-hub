import { suggestFixPath } from '../paths'
import { signInPath } from '@/modules/accounts/paths'

/** What the suggestion page does for a request (the page only carries it out). */
export type SuggestFixRoute =
  | { kind: 'not_found' }
  | { kind: 'redirect'; to: string }
  | { kind: 'unavailable' }
  | { kind: 'page'; edition: string; note: string | undefined }

/**
 * The branches of the suggestion page, in order. `deck` is the deck as the public page reads it
 * (`edition` already the asked one, or the deck's default when it is missing or unknown); only a
 * published deck takes suggestions. A signed-out visitor goes to the sign-in and comes back to the
 * same address, edition and note kept. Without the feature, or without a working link, the short
 * « no corrections » page; `access` is read only when it is needed.
 */
export async function suggestFixRoute(input: {
  locale: string
  deck: { handle: string; deckId: string; edition: string; published: boolean } | null
  note: string | undefined
  signedIn: () => Promise<boolean>
  featureOn: boolean
  access: () => Promise<'open' | 'not_found' | 'not_linked'>
}): Promise<SuggestFixRoute> {
  const { deck, locale } = input
  if (!deck?.published) return { kind: 'not_found' }
  if (!(await input.signedIn())) {
    const back = suggestFixPath(locale, deck.handle, deck.deckId, deck.edition, input.note)
    return { kind: 'redirect', to: `${signInPath(locale)}?retour=${encodeURIComponent(back)}` }
  }
  if (!input.featureOn) return { kind: 'unavailable' }
  const access = await input.access()
  if (access === 'not_found') return { kind: 'not_found' }
  if (access === 'not_linked') return { kind: 'unavailable' }
  return {
    kind: 'page',
    edition: deck.edition,
    note: input.note === undefined || input.note === '' ? undefined : input.note,
  }
}
