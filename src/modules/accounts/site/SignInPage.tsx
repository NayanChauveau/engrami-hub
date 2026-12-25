import { isSafeReturn } from '@/site/return-path'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { Notice } from '@/site/ui/primitives/feedback/Notice'
import { siteAccountMessages as accountMessages } from './messages'
import {
  accountPath,
  asDeletionLinkError,
  deletionLinkError,
  providerFailureOf,
  tooManyError,
} from '../paths'
import { googleSignIn, visitorSession } from '../server'
import { AccountCard } from '../ui/AccountCard'
import { ProviderSignIn } from './ProviderSignIn'
import { SignInForm } from './SignInForm'
import {
  accountMetadata,
  accountPage,
  errorParam,
  failureParam,
  type AccountPageProps,
} from '../ui/page-shell'

export const generateMetadata = accountMetadata('signIn')

/** The kit's page props, with Engrami's `retour`: where a visitor sent to sign in goes back. */
type SignInPageProps = Omit<AccountPageProps, 'searchParams'> & {
  searchParams: Promise<Awaited<AccountPageProps['searchParams']> & { retour?: string | string[] }>
}

/**
 * Sign-in by magic link, in a centered card (« lien envoyé » is the form's own state), and with
 * Google when the site offers it (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET both set; off
 * otherwise): « Continuer avec Google », then « ou », above the form (the kit's ProviderSignIn). A
 * used or expired link comes back here with Better Auth's `?error=`, a failed Google sign-in with
 * `?echec=google`, shown at the top of the card; a visitor already signed in goes to their account
 * (with the error of a failed deletion link, or of one refused by the rate limit).
 */
export default async function SignInPage(props: SignInPageProps) {
  return accountPage(props, async (locale) => {
    const error = await errorParam(props)
    const { retour } = await props.searchParams
    const returnPath = isSafeReturn(retour, locale) ? retour : accountPath(locale)
    const linkError = asDeletionLinkError(error)
    if (await visitorSession(await headers()))
      redirect(linkError ? `${accountPath(locale)}?error=${linkError}` : returnPath)
    const t = accountMessages[locale]
    const failed = providerFailureOf(await failureParam(props))
    const google = googleSignIn()
    const notice = failed
      ? `${t.providers.failed(failed === 'apple' ? 'Apple' : 'Google')} ${t.providers.failedHint}`
      : error === deletionLinkError
        ? t.account.deletionLinkError
        : error === tooManyError
          ? t.signIn.tooMany
          : error && t.signIn.linkError
    return (
      <AccountCard title={t.signIn.title} lead={t.signIn.intro}>
        {notice && <Notice tone="error">{notice}</Notice>}
        {google && <ProviderSignIn locale={locale} google returnPath={returnPath} />}
        <SignInForm locale={locale} returnPath={returnPath} />
      </AccountCard>
    )
  })
}
