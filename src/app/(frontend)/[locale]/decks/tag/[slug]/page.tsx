import TagPage from '@/modules/decks/ui/TagPage'
import { tagPath } from '@/modules/decks/paths'
import { decodeSegment, shellPage } from '@/site/PublicShell'

export { generateMetadata } from '@/modules/decks/ui/TagPage'
export default shellPage(TagPage, ({ slug }) => ({
  fr: tagPath('fr', decodeSegment(slug)),
  en: tagPath('en', decodeSegment(slug)),
}))
