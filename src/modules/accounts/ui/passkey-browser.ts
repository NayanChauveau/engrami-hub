'use client'
import {
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'

/**
 * Passkeys in the browser (K4; CPT-098, CPT-099, CPT-101), without any look: what the device can
 * do, the system's sheet to add one, and a sign-in by the one the browser suggests. The site's
 * routes are Better Auth's passkey plugin's, under /api/auth/passkey (adapters/better-auth/passkeys.ts).
 */

/** The kind of device, for the words of the question (CPT-098: the name follows the device). */
export type PasskeyDevice = 'face' | 'touch' | 'fingerprint' | 'other'

/** Whether this browser knows passkeys at all. */
export const passkeysSupported = (): boolean =>
  typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'

/** Whether the device can make a passkey of its own (Face ID, Touch ID, a fingerprint…). */
export async function platformPasskeyAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

/** Whether the browser suggests its passkeys in an email field (CPT-099). */
export async function passkeyAutofillAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false
  const check = (
    PublicKeyCredential as unknown as { isConditionalMediationAvailable?: () => Promise<boolean> }
  ).isConditionalMediationAvailable
  try {
    return typeof check === 'function' ? await check.call(PublicKeyCredential) : false
  } catch {
    return false
  }
}

/** The device's way, read from the browser's agent: an iPhone's face, a Mac's touch… */
export function passkeyDeviceOf(userAgent: string): PasskeyDevice {
  if (/iPhone|iPad/.test(userAgent)) return 'face'
  if (userAgent.includes('Macintosh')) return 'touch'
  if (userAgent.includes('Android')) return 'fingerprint'
  return 'other'
}

/** The answer of a passkey route: ok, the sign-in needs a code first, refused, or cancelled. */
export type PasskeyOutcome = 'ok' | 'code' | 'refused' | 'cancelled' | 'failed'

const get = (path: string) => fetch(`/api/auth/passkey/${path}`, { credentials: 'same-origin' })
const post = (path: string, body: unknown) =>
  fetch(`/api/auth/passkey/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const cancelled = (error: unknown) =>
  error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')

/**
 * Adds a passkey to the signed-in account (CPT-101): the site's options, the system's sheet, then
 * the site keeps the public key. `code`: the sign-in is not recent, a code by email comes first.
 */
export async function addPasskey(): Promise<PasskeyOutcome> {
  const options = await get('generate-register-options')
  if (options.status === 403) return 'code'
  if (!options.ok) return 'failed'
  let response: Awaited<ReturnType<typeof startRegistration>>
  try {
    response = await startRegistration({
      optionsJSON: (await options.json()) as PublicKeyCredentialCreationOptionsJSON,
    })
  } catch (error) {
    return cancelled(error) ? 'cancelled' : 'failed'
  }
  const verified = await post('verify-registration', { response })
  return verified.ok ? 'ok' : 'failed'
}

/**
 * Signs in by a passkey (CPT-099): with `autofill`, the browser suggests it in the email field
 * (`autocomplete="username webauthn"`) and the sheet opens when the person picks it. A passkey the
 * site no longer knows (removed in Mon compte) is refused: the browser is told to forget it when
 * it can, and the code stays offered.
 */
export async function signInWithPasskey(autofill: boolean): Promise<PasskeyOutcome> {
  const options = await get('generate-authenticate-options')
  if (!options.ok) return 'failed'
  const json = (await options.json()) as PublicKeyCredentialRequestOptionsJSON
  let response: Awaited<ReturnType<typeof startAuthentication>>
  try {
    response = await startAuthentication({ optionsJSON: json, useBrowserAutofill: autofill })
  } catch (error) {
    return cancelled(error) ? 'cancelled' : 'failed'
  }
  const verified = await post('verify-authentication', { response })
  if (verified.ok) return 'ok'
  forgetPasskey(json.rpId, response.id)
  return 'refused'
}

/** Stops the suggestion in the email field (a code asked, the page left): a new one replaces it. */
export function stopPasskeySignIn(): void {
  WebAuthnAbortService.cancelCeremony()
}

/** Tells the browser to forget a passkey the site refused (where it can, CPT-099). */
function forgetPasskey(rpId: string | undefined, credentialId: string): void {
  const signal = (
    PublicKeyCredential as unknown as {
      signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>
    }
  ).signalUnknownCredential
  if (typeof signal !== 'function' || !rpId) return
  void signal.call(PublicKeyCredential, { rpId, credentialId }).catch(() => undefined)
}
