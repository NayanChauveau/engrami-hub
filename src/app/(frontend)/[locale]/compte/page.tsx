import AccountPage from '@/modules/accounts/site/AccountPage'
import { accountPath } from '@/modules/accounts/paths'
import { shellPage } from '@/site/PublicShell'

export { generateMetadata } from '@/modules/accounts/site/AccountPage'
export default shellPage(AccountPage, () => ({ fr: accountPath('fr'), en: accountPath('en') }))
