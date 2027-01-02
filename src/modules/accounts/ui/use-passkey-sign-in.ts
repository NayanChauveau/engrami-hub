'use client'
import { useEffect, useEffectEvent, useState } from 'react'
import { passkeyAutofillAvailable, signInWithPasskey, stopPasskeySignIn } from './passkey-browser'

/**
 * A sign-in by passkey from the email field (CPT-099), without any look: where the site opens
 * passkeys and the browser suggests them, the suggestion waits in the field (its
 * `autocomplete="username webauthn"`); picked, the system's sheet opens and the person is signed
 * in, without a code. The code is never hidden: typing the email still asks for one. A passkey
 * the site no longer knows is refused (`refused`), and the browser waits for another try.
 */
export function usePasskeySignIn(
  enabled: boolean,
  onSignedIn: () => void | Promise<void>,
): { refused: boolean } {
  const [refused, setRefused] = useState(false)
  const signedIn = useEffectEvent(() => onSignedIn())
  useEffect(() => {
    if (!enabled) return
    let live = true
    const wait = async () => {
      if (!(await passkeyAutofillAvailable())) return
      // A refused passkey waits for another pick; cancelled or failed, the code stays alone.
      for (;;) {
        const outcome = await signInWithPasskey(true)
        if (!live || outcome === 'cancelled' || outcome === 'failed') return
        if (outcome === 'ok') {
          await signedIn()
          return
        }
        setRefused(true)
      }
    }
    void wait()
    return () => {
      live = false
      stopPasskeySignIn()
    }
  }, [enabled])
  return { refused }
}
