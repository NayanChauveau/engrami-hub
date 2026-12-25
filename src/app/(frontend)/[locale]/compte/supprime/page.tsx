import DeletedPage from '@/modules/accounts/site/DeletedPage'
import { deletedPath } from '@/modules/accounts/paths'
import { shellPage } from '@/site/PublicShell'

export { generateMetadata } from '@/modules/accounts/site/DeletedPage'
export default shellPage(DeletedPage, () => ({ fr: deletedPath('fr'), en: deletedPath('en') }))
