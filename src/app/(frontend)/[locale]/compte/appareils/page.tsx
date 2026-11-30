import DevicesPage from '@/modules/decks/ui/DevicesPage'
import { devicesPath } from '@/modules/decks/paths'
import { shellPage } from '@/site/PublicShell'
export { generateMetadata } from '@/modules/decks/ui/DevicesPage'
export default shellPage(DevicesPage, () => ({ fr: devicesPath('fr'), en: devicesPath('en') }))
