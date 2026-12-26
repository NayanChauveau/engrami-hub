'use client'
import { useState, type SyntheticEvent } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { accountPath } from '../paths'
import { isEmailAddress } from './use-code-sign-in'

/**
 * Sign-in by a magic link, without any look (refonte du kit, K6a). The answer is the same
 * whether or not the address has an account, and so is the outcome a page shows.
 */
export type MagicLinkOutcome = 'sent' | 'tooMany' | 'refused' | 'error' | null

/** Better Auth's answer to the link's request, as the page tells it (403: an address refused). */
export const magicLinkOutcomeOf = (status: number): MagicLinkOutcome =>
  status >= 200 && status <= 299
    ? 'sent'
    : status === 429
      ? 'tooMany'
      : status === 403
        ? 'refused'
        : 'error'

export interface MagicLinkSignIn {
  email: string
  setEmail: (email: string) => void
  /** The address typed is not one: nothing was sent. */
  invalid: boolean
  busy: boolean
  outcome: MagicLinkOutcome
  submit: (event?: SyntheticEvent) => void
}

export function useMagicLinkSignIn(locale: Locale): MagicLinkSignIn {
  const [email, setEmail] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<MagicLinkOutcome>(null)

  async function send(address: string) {
    setBusy(true)
    setOutcome(null)
    try {
      const response = await fetch('/api/auth/sign-in/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: address, callbackURL: accountPath(locale) }),
      })
      setOutcome(magicLinkOutcomeOf(response.status))
    } catch {
      setOutcome('error')
    } finally {
      setBusy(false)
    }
  }

  return {
    email,
    setEmail,
    invalid,
    busy,
    outcome,
    submit: (event) => {
      event?.preventDefault()
      const address = email.trim()
      if (!isEmailAddress(address)) {
        setInvalid(true)
        return
      }
      setInvalid(false)
      void send(address)
    },
  }
}
