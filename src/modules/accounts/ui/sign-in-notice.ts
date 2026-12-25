import type { Locale } from '@/core/i18n/locales'
import { accountMessages } from '../messages'
import { deletionLinkError, tooManyError, type SignInProvider } from '../paths'

/** The notice of the page for the address's `error`, if any. */
export function signInNotice(locale: Locale, error: string | undefined): string | null {
  const t = accountMessages[locale]
  if (!error) return null
  if (error === deletionLinkError) return t.account.deletionLinkError
  if (error === tooManyError) return t.signIn.tooMany
  return t.signIn.linkError
}

const providerNames: Record<SignInProvider, string> = { google: 'Google', apple: 'Apple' }

/** Back from a provider in failure (`?echec=`, rule CPT-071): what the sign-in page says. */
export function providerNotice(locale: Locale, failed: SignInProvider | null): string | null {
  if (!failed) return null
  const t = accountMessages[locale].providers
  return `${t.failed(providerNames[failed])} ${t.failedHint}`
}
