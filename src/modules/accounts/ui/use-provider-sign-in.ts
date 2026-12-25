'use client'
import '@/core/zod'
import { useState } from 'react'
import { z } from 'zod'
import type { Locale } from '@/core/i18n/locales'
import { accountPath, appleRelayPath, providerErrorCallback, type SignInProvider } from '../paths'

/**
 * Sign-in with a provider, without any look (272, rule CPT-071): Better Auth gives the provider's
 * page, the browser goes there, and comes back signed in to `returnPath` (the account by default),
 * or to the sign-in page with `?echec=` when it did not work.
 */
const started = z.object({ url: z.url() })

export interface ProviderSignIn {
  busy: SignInProvider | null
  /** The provider whose page could not be opened: nothing left the site. */
  failed: SignInProvider | null
  start: (provider: SignInProvider) => void
}

export function useProviderSignIn(
  locale: Locale,
  navigate: (url: string) => void,
  returnPath: string = accountPath(locale),
): ProviderSignIn {
  const [busy, setBusy] = useState<SignInProvider | null>(null)
  const [failed, setFailed] = useState<SignInProvider | null>(null)

  async function go(provider: SignInProvider) {
    setBusy(provider)
    setFailed(null)
    try {
      const response = await fetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          callbackURL: returnPath,
          // A new account opened by Apple behind a hidden address is asked once (CPT-073).
          ...(provider === 'apple' ? { newUserCallbackURL: appleRelayPath(locale) } : {}),
          errorCallbackURL: providerErrorCallback(locale, provider, returnPath),
        }),
      })
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
      navigate(started.parse(await response.json()).url)
    } catch {
      setFailed(provider)
      setBusy(null)
    }
  }

  return { busy, failed, start: (provider) => void go(provider) }
}
