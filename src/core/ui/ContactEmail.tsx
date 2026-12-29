import type { Locale } from '@/core/i18n/locales'
import { ObfuscatedEmail } from './ObfuscatedEmail'

const atWord: Record<Locale, string> = { fr: 'arobase', en: 'at' }

/** The two parts of an address (split at its last @), or null when it is not one. */
export function emailParts(email: string | null | undefined) {
  const value = email?.trim() ?? ''
  const at = value.lastIndexOf('@')
  if (at < 1 || at === value.length - 1) return null
  return { user: value.slice(0, at), domain: value.slice(at + 1) }
}

/**
 * The way to show a public address (the `contactEmail` of the site settings, for example) on a
 * page: never write it, or `mailto:`, in the server HTML. Render it from a server component (a
 * footer, a page), so the whole address stays on the server and only its two parts reach the
 * browser; nothing is shown for a value that is not an address.
 */
export function ContactEmail({
  email,
  locale,
  className,
}: {
  email: string | null | undefined
  locale: Locale
  className?: string | undefined
}) {
  const parts = emailParts(email)
  if (!parts) return null
  return <ObfuscatedEmail {...parts} at={atWord[locale]} className={className} />
}
