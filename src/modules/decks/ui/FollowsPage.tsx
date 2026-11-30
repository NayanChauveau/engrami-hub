import { redirect } from 'next/navigation'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import { followsPath } from '../paths'
import { listFollows } from '../server'
import { unfollowEditionAction } from './actions'
import { AuthorShell } from './AuthorShell'
import { FollowsView } from './FollowsView'
import { accountPage, authorMetadata } from './page-shell'
import { displayedCustomer, sitePayload } from './session'

export const generateMetadata = authorMetadata((locale) => deckMessages[locale].follows.listTitle)

/** « Mes decks suivis » (`/{locale}/compte/suivis`): the signed-in visitor's followed editions. */
export default async function FollowsPage(props: { params: Promise<{ locale: string }> }) {
  return accountPage(props, async (locale) => {
    const payload = await sitePayload()
    const customerId = await displayedCustomer(payload)
    if (customerId === null)
      redirect(`${signInPath(locale)}?retour=${encodeURIComponent(followsPath(locale))}`)
    const { follows } = await listFollows(payload, customerId)
    return (
      <AuthorShell locale={locale} current="follows">
        <FollowsView locale={locale} follows={follows} unfollow={unfollowEditionAction} />
      </AuthorShell>
    )
  })
}
