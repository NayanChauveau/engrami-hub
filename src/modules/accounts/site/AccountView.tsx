import type { Locale } from '@/core/i18n/locales'
import { Notice } from '@/site/ui/primitives/feedback/Notice'
import { siteAccountMessages as accountMessages } from './messages'
import type { AccountLink } from '../extension'
import { accountPath, tooManyError, type DeletionLinkError } from '../paths'
import { AccountActions } from './AccountActions'
import { card } from '../ui/AccountCard'
import { AccountShell } from '../ui/AccountShell'

/** "Mon compte", in the account navigation: the visitor's address, then what they can do. */
export function AccountView({
  locale,
  email,
  contact,
  linkError,
  links = [],
  navigate,
}: {
  locale: Locale
  email: string
  /** Where to ask for the removal of published decks. */
  contact: string
  /** Back from a deletion link that deleted nothing (`?error=deletion_link`, or `too_many`). */
  linkError?: DeletionLinkError | undefined
  /** Pages other modules add to the account (for example the author space). */
  links?: readonly AccountLink[]
  /** Tests only: where the actions go once signed out. */
  navigate?: (url: string) => void
}) {
  const messages = accountMessages[locale]
  const t = messages.account
  return (
    <AccountShell locale={locale} links={links} current={accountPath(locale)}>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t.title}</h1>
      {linkError && (
        <Notice tone="error">
          {linkError === tooManyError ? messages.signIn.tooMany : t.deletionLinkError}
        </Notice>
      )}
      <div className={card}>
        <p className="text-sm">
          {t.signedInAs} <strong className="font-semibold break-all">{email}</strong>
        </p>
      </div>
      <AccountActions
        locale={locale}
        email={email}
        contact={contact}
        {...(navigate ? { navigate } : {})}
      />
    </AccountShell>
  )
}
