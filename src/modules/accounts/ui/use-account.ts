'use client'
import { useEffect, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { accountPath, signInPath } from '../paths'
import { leave, useAccountRequest } from './account-client'

/**
 * « Mon compte » without any look (refonte du kit, K6a): signing out and deleting the account,
 * as states a site's page draws with its own components. The kit's `AccountSessions` and
 * `AccountDeletion` are one such page.
 */

export interface AccountSessionsState {
  busy: boolean
  failed: boolean
  /** Signs out here, then goes to the sign-in page. */
  signOut: () => void
  /** Signs out on every device, then goes to the sign-in page. */
  signOutEverywhere: () => void
}

export function useAccountSessions(
  locale: Locale,
  navigate: (url: string) => void = leave,
): AccountSessionsState {
  const { busy, failed, act } = useAccountRequest(locale, navigate)
  // A page cannot set cookies: Better Auth's own route extends the session (and its cookie) here.
  useEffect(() => {
    // The body is read to the end: an unread answer stays open in the browser.
    void fetch('/api/auth/get-session')
      .then((response) => response.arrayBuffer())
      .catch(() => undefined)
  }, [])
  const out = (path: 'sign-out' | 'revoke-sessions') =>
    void act(path, {}, () => {
      navigate(signInPath(locale))
    })
  return {
    busy,
    failed,
    signOut: () => {
      out('sign-out')
    },
    signOutEverywhere: () => {
      out('revoke-sessions')
    },
  }
}

/**
 * Where the deletion stands: not asked, asked here and waiting for its confirmation, or its email
 * sent (the link of that email confirms it a second time).
 */
export type AccountDeletionStep = 'idle' | 'confirming' | 'sent'

export interface AccountDeletionState {
  step: AccountDeletionStep
  busy: boolean
  failed: boolean
  start: () => void
  cancel: () => void
  /** Asks Better Auth for the deletion; a deletion blocked meanwhile draws the page again (409). */
  confirm: () => void
}

export function useAccountDeletion(
  locale: Locale,
  navigate: (url: string) => void = leave,
): AccountDeletionState {
  const { busy, failed, act } = useAccountRequest(locale, navigate)
  const [step, setStep] = useState<AccountDeletionStep>('idle')
  return {
    step,
    busy,
    failed,
    start: () => {
      setStep('confirming')
    },
    cancel: () => {
      setStep('idle')
    },
    confirm: () =>
      void act('delete-user', { callbackURL: accountPath(locale) }, () => {
        setStep('sent')
      }),
  }
}
