// The contract of the `@slot/AccountFrame` slot: what the site's own receives (refonte du kit, K6b-2:
// the default view is the site's, src/site/slots/AccountFrame.tsx; this stays the kit's, without a look).
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

/** The account pages a module draws for the site (`accounts`): sign-in, « Mon compte », goodbye. */
export type AccountFramePage = 'sign-in' | 'account' | 'deleted'

export interface AccountFrameProps {
  locale: Locale
  page: AccountFramePage
  /** The same page in each language (`/fr/compte`, `/en/compte`), for a language switch. */
  paths: Record<Locale, string>
  /** The page drawn by the module, its `<main>` included. */
  children: ReactNode
}
