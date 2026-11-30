import FollowsPage from '@/modules/decks/ui/FollowsPage'
import { followsPath } from '@/modules/decks/paths'
import { shellPage } from '@/site/PublicShell'
export { generateMetadata } from '@/modules/decks/ui/FollowsPage'
export default shellPage(FollowsPage, () => ({ fr: followsPath('fr'), en: followsPath('en') }))
