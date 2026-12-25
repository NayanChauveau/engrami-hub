// The contract of the `@slot/DeletionBlockers` slot: what the site's own receives (refonte du kit, K6b-2:
// the default view is the site's, src/site/slots/DeletionBlockers.tsx; this stays the kit's, without a look).
import type { Locale } from '@/core/i18n/locales'

/** One reason that stops an account's deletion, as the `accounts` module receives it. */
export interface DeletionBlockerItem {
  code: string
  count?: number
  /** What to settle, in the visitor's language. */
  message: string
  /** Where to settle it, and the words of that link (both or neither). */
  href?: string
  label?: string
  /** What follows the link, when the sentence goes on after it. */
  after?: string
}

export interface DeletionBlockersProps {
  locale: Locale
  /** « Avant de supprimer votre compte, réglez d'abord : » */
  title: string
  blockers: readonly DeletionBlockerItem[]
}
