'use client'
import { useState } from 'react'
import type { AccountButtonLook, AccountLook } from '@/core/slots/AccountSections'
import type { Locale } from '@/core/i18n/locales'
import { accountPath, deletionBlockedError } from '../paths'

const post = (path: string, body: unknown = {}) =>
  fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

/** A full navigation: nothing of the signed-in page stays in the client router's cache. */
export const leave = (url: string) => {
  window.location.assign(url)
}

/**
 * One request to Better Auth's own routes from « Mon compte », with its waiting and its failure.
 * A deletion refused meanwhile (409) draws the page again, which says what blocks it.
 */
export function useAccountRequest(locale: Locale, navigate: (url: string) => void) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function act(path: string, body: unknown, done: () => void) {
    setBusy(true)
    setFailed(false)
    try {
      const response = await post(path, body)
      if (response.status === 409) {
        navigate(`${accountPath(locale)}?error=${deletionBlockedError}`)
        return
      }
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
      done()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return { busy, failed, act }
}

/** A button's variant and the site's attributes, from the page's look (`@slot/AccountSections`). */
export function lookOf(
  look: AccountLook | undefined,
  button: AccountButtonLook | undefined,
  starter: NonNullable<AccountButtonLook['variant']>,
) {
  return {
    ...(look?.attributes ?? {}),
    variant: button?.variant ?? starter,
    ...(button?.danger ? { 'data-tone': 'danger' } : {}),
  }
}
