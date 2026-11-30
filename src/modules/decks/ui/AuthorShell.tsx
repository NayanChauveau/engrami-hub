import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { AccountShell } from '@/modules/accounts/ui/AccountShell'
import { authorSpacePath, devicesPath, followsPath } from '../paths'
import { deckAccountLinks } from './account-links'

const currentPath = { decks: authorSpacePath, follows: followsPath, devices: devicesPath }

/**
 * The frame of the decks module's account pages (author space, followed decks, devices): the
 * account navigation shared with « Compte », the page shown marked.
 */
export function AuthorShell({
  locale,
  current,
  children,
}: {
  locale: Locale
  current: keyof typeof currentPath
  children: ReactNode
}) {
  return (
    <AccountShell
      locale={locale}
      links={deckAccountLinks(locale)}
      current={currentPath[current](locale)}
    >
      {children}
    </AccountShell>
  )
}
