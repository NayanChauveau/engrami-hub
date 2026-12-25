import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { site } from '@/core/site'
import { asDeletionLinkError, signInPath } from '../paths'
import { visitorSession } from '../server'
import { accountLinks } from './account-links'
import { AccountView } from './AccountView'
import { accountMetadata, accountPage, errorParam, type AccountPageProps } from '../ui/page-shell'

export const generateMetadata = accountMetadata('account')

/** "Mon compte", for a signed-in visitor; the others go to the sign-in page. */
export default async function AccountPage(props: AccountPageProps) {
  return accountPage(props, async (locale) => {
    const linkError = asDeletionLinkError(await errorParam(props))
    const visitor = await visitorSession(await headers())
    if (!visitor)
      redirect(linkError ? `${signInPath(locale)}?error=${linkError}` : signInPath(locale))
    return (
      <AccountView
        locale={locale}
        email={visitor.email}
        contact={`bonjour@${site.identity.domain}`}
        linkError={linkError}
        links={await accountLinks(locale)}
      />
    )
  })
}
