import Link from 'next/link'
import { siteAccountMessages as accountMessages } from './messages'
import { AccountCard } from '../ui/AccountCard'
import { accountMetadata, accountPage, type AccountPageProps } from '../ui/page-shell'

export const generateMetadata = accountMetadata('deleted')

/** Where the confirmation link of a deletion lands, once the account is gone. */
export default async function DeletedPage(props: AccountPageProps) {
  return accountPage(props, (locale) => {
    const t = accountMessages[locale].deleted
    return (
      <AccountCard title={t.title} lead={t.body}>
        <p className="text-center text-sm">
          <Link
            href={`/${locale}`}
            className="font-medium text-brand underline-offset-2 hover:underline outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t.back}
          </Link>
        </p>
      </AccountCard>
    )
  })
}
