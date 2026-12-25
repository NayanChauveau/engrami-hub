import SignInPage from '@/modules/accounts/site/SignInPage'
import { signInPath } from '@/modules/accounts/paths'
import { shellPage } from '@/site/PublicShell'

export { generateMetadata } from '@/modules/accounts/site/SignInPage'
export default shellPage(SignInPage, () => ({ fr: signInPath('fr'), en: signInPath('en') }))
