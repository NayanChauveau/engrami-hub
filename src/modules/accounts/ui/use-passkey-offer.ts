'use client'
import { useState } from 'react'
import {
  addPasskey,
  passkeyDeviceOf,
  platformPasskeyAvailable,
  type PasskeyDevice,
} from './passkey-browser'

/**
 * « Se connecter avec Face ID la prochaine fois ? » just after a sign-in (CPT-098), without any
 * look. Asked where the site opens passkeys, the device can make one, and this browser was not
 * asked yet (kept on the device: nothing of ours follows it). « Activer » opens the system's
 * sheet (the sign-in is recent: no code); « Pas maintenant », or the sheet closed, says nothing
 * more. Either way the person then goes where they were going. Never during a sale or a payment:
 * only the sign-in page asks it, never the code boxes of a purchase.
 */

/** This browser was asked once: the question is not asked again here (CPT-098). */
export const PASSKEY_OFFER_ASKED = 'accounts.passkey-offer-asked'

const asked = () => {
  try {
    return window.localStorage.getItem(PASSKEY_OFFER_ASKED) === '1'
  } catch {
    return true
  }
}
const remember = () => {
  try {
    window.localStorage.setItem(PASSKEY_OFFER_ASKED, '1')
  } catch {
    // A browser that keeps nothing is asked again next time: never an error.
  }
}

export interface PasskeyOfferState {
  /** The device's way when the question shows; null, no question. */
  offer: PasskeyDevice | null
  busy: boolean
  /** Whether to ask, after a sign-in: true, the question shows; false, go on at once. */
  check: () => Promise<boolean>
  accept: () => Promise<void>
  decline: () => void
}

export function usePasskeyOffer(enabled: boolean): PasskeyOfferState {
  const [offer, setOffer] = useState<PasskeyDevice | null>(null)
  const [busy, setBusy] = useState(false)
  return {
    offer,
    busy,
    check: async () => {
      if (!enabled || asked() || !(await platformPasskeyAvailable())) return false
      setOffer(passkeyDeviceOf(window.navigator.userAgent))
      return true
    },
    accept: async () => {
      setBusy(true)
      remember()
      try {
        await addPasskey()
      } finally {
        setBusy(false)
        setOffer(null)
      }
    },
    decline: () => {
      remember()
      setOffer(null)
    },
  }
}
