import Link from 'next/link'
import type { ReactNode } from 'react'
import { BookOpenIcon, UserRoundIcon } from 'lucide-react'
import { guidePath } from '@/core/i18n/guide'
import type { Locale } from '@/core/i18n/locales'
import type { AccountLink } from '../extension'
import { siteAccountMessages as accountMessages } from '../site/messages'
import { accountPath } from '../paths'

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
const item = `inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm whitespace-nowrap ${focus}`
const itemOn = `${item} bg-secondary font-semibold text-brand`
const itemOff = `${item} text-muted-foreground hover:bg-muted hover:text-foreground`

/**
 * The frame of every account page: one navigation, « Pages de votre compte » (the pages other
 * modules add, through `accountLinks`, then « Compte » and « Guide »), beside the page; under
 * 768 px, the same links as tabs above it. `current` is the address of the page shown.
 */
export function AccountShell({
  locale,
  links,
  current,
  children,
}: {
  locale: Locale
  links: readonly AccountLink[]
  current: string
  children: ReactNode
}) {
  const t = accountMessages[locale].account
  const all: readonly AccountLink[] = [
    ...links,
    { href: accountPath(locale), label: t.nav.account, Icon: UserRoundIcon },
    { href: guidePath(locale), label: t.nav.guide, Icon: BookOpenIcon },
  ]
  return (
    <div className="mx-auto grid w-full max-w-[1120px] min-w-0 grid-cols-1 gap-6 px-4 py-6 sm:px-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10 md:py-10">
      <nav aria-label={t.linksLabel} className="min-w-0">
        <ul className="flex gap-1 overflow-x-auto border-b border-border pb-2 md:sticky md:top-6 md:flex-col md:overflow-visible md:border-r md:border-b-0 md:pr-4 md:pb-0">
          {all.map(({ href, label, Icon }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={href === current ? 'page' : undefined}
                className={href === current ? itemOn : itemOff}
              >
                {Icon ? <Icon aria-hidden="true" size={16} /> : null}
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
    </div>
  )
}
