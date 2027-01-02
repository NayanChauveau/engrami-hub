import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { Locale } from '@/core/i18n/locales'
import { accountPath, asDeletionLinkError, providerFailureOf } from '../paths'
import { appleSignIn, googleSignIn, passkeySignIn, visitorSession } from '../server'
import { providerNotice, signInNotice } from './sign-in-notice'

/**
 * What the sign-in page shows, without any look (refonte du kit, K6a). A used or expired link
 * comes back with Better Auth's `?error=`; a visitor already signed in goes to their account (with
 * the error of a failed deletion link, or of one refused by the rate limit).
 */

/**
 * Redirects a visitor already signed in; otherwise the page's notice, and whether it offers Google
 * and Apple (CPT-071). Back from a provider in failure (`?echec=`), Better Auth's own `error` comes too: the
 * page tells the provider's failure, never that a link expired.
 */
export async function signInState(
  locale: Locale,
  error: string | undefined,
  failure?: string,
): Promise<{ notice: string | null; google: boolean; apple: boolean; passkey: boolean }> {
  const linkError = asDeletionLinkError(error)
  if (await visitorSession(await headers()))
    redirect(linkError ? `${accountPath(locale)}?error=${linkError}` : accountPath(locale))
  const failed = providerFailureOf(failure)
  return {
    notice: failed ? providerNotice(locale, failed) : signInNotice(locale, error),
    google: googleSignIn(),
    apple: appleSignIn(),
    // CPT-099: the browser suggests its passkeys in the email field.
    passkey: passkeySignIn(),
  }
}
