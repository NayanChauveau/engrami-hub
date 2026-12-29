import SuggestFixPage from '@/modules/decks/ui/SuggestFixPage'
import { deckPagePath } from '@/modules/decks/paths'
import { decodeSegment, shellPage } from '@/site/PublicShell'

export { generateMetadata } from '@/modules/decks/ui/SuggestFixPage'
export default shellPage(SuggestFixPage, ({ handle, deck }) => ({
  fr: `${deckPagePath('fr', decodeSegment(handle), decodeSegment(deck))}/corriger`,
  en: `${deckPagePath('en', decodeSegment(handle), decodeSegment(deck))}/corriger`,
}))
