// Sign-in with Apple (refonte du kit, 272): off unless its four variables are set; the address
// Apple verified is the only link to an account; nothing else of Apple is kept. Same design as
// google.ts; Apple's client secret is a token the site signs with its key, renewed at each start.
import { createPrivateKey, sign } from 'node:crypto'
import type { OAuth2Tokens } from 'better-auth/oauth2'
import type { AppleProfile } from 'better-auth/social-providers'

/** The site's Apple settings (optional): all four, or Apple sign-in stays off. */
export type AppleEnv = Readonly<Record<string, string | undefined>> & {
  /** The Services ID, the « client » of the web sign-in (com.example.site). */
  APPLE_CLIENT_ID?: string | undefined
  APPLE_TEAM_ID?: string | undefined
  /** The id of the « Sign in with Apple » key. */
  APPLE_KEY_ID?: string | undefined
  /** That key, the .p8 file's PEM text (line breaks as they are, or written \n). */
  APPLE_PRIVATE_KEY?: string | undefined
  /** The site's iPhone app (optional): its bundle id, the audience of the native sheet's token. */
  APPLE_APP_BUNDLE_ID?: string | undefined
}

const VARIABLES = ['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'] as const

export interface AppleCredentials {
  clientId: string
  teamId: string
  keyId: string
  privateKey: string
}

/** Apple's settings when all four are set; otherwise Apple sign-in stays off. */
export function appleCredentials(env: AppleEnv): AppleCredentials | undefined {
  const [clientId, teamId, keyId, privateKey] = VARIABLES.map((name) => env[name] || undefined)
  return clientId && teamId && keyId && privateKey
    ? { clientId, teamId, keyId, privateKey: privateKey.replaceAll('\\n', '\n') }
    : undefined
}

/**
 * The variables missing when some are set: a configuration mistake the module logs (by name,
 * never by value), while the site still starts without Apple. None set: nothing is missing.
 */
export function missingAppleVariables(env: AppleEnv): string[] {
  const missing = VARIABLES.filter((name) => !env[name])
  return missing.length === VARIABLES.length ? [] : missing
}

/** Whether the sign-in page offers Apple. */
export function isAppleEnabled(env: AppleEnv = process.env): boolean {
  return appleCredentials(env) !== undefined
}

/** How long a client secret lasts: Apple refuses more than six months; each start makes a new one. */
export const APPLE_SECRET_DAYS = 150

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** The client secret Apple asks for: a token signed ES256 with the site's key (Apple's docs). */
export function appleClientSecret(credentials: AppleCredentials, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000)
  const signed = `${base64url({ alg: 'ES256', kid: credentials.keyId })}.${base64url({
    iss: credentials.teamId,
    iat,
    exp: iat + APPLE_SECRET_DAYS * 24 * 3600,
    aud: 'https://appleid.apple.com',
    sub: credentials.clientId,
  })}`
  const signature = sign('sha256', Buffer.from(signed), {
    key: createPrivateKey(credentials.privateKey),
    dsaEncoding: 'ieee-p1363',
  })
  return `${signed}.${signature.toString('base64url')}`
}

/** The payload of a JWT, or `null` when it is not one. */
function jwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const payload: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Who signed in, from the id token of Apple's token response (fetched by Better Auth from Apple's
 * token endpoint over TLS). Only a verified address is accepted (Apple writes the flag as `true`
 * or as `"true"`): otherwise `null`, a failed sign-in, nothing created or linked. No name: not the
 * one in the token, nor the one Apple sends along the first time.
 */
export function appleUserInfo(token: OAuth2Tokens): Promise<{
  user: { email: string; name: ''; emailVerified: true }
  data: AppleProfile
} | null> {
  const payload = token.idToken ? jwtPayload(token.idToken) : null
  if (!payload) return Promise.resolve(null)
  const { sub, email, email_verified: verified } = payload
  if (typeof sub !== 'string' || !sub || typeof email !== 'string' || !email)
    return Promise.resolve(null)
  if (verified !== true && verified !== 'true') return Promise.resolve(null)
  return Promise.resolve({
    user: { email, name: '' as const, emailVerified: true as const },
    data: { ...(payload as unknown as AppleProfile), name: '' },
  })
}

/** An address Apple hides behind its relay (CPT-073): the person chose not to share theirs. */
export const isRelayAddress = (email: string): boolean =>
  /@privaterelay\.appleid\.com$/i.test(email.trim())

/** Better Auth's `socialProviders`: Apple when its settings are set, otherwise none. */
export function appleProvider(env: AppleEnv, now: Date = new Date()) {
  const credentials = appleCredentials(env)
  if (!credentials) return {}
  return {
    apple: {
      clientId: credentials.clientId,
      clientSecret: appleClientSecret(credentials, now),
      getUserInfo: appleUserInfo,
      // The iPhone's native sheet (CPT-071) hands the server an id token: accepted only once the
      // app's bundle is set, and only one made for the site or its app (Better Auth checks the
      // signature, the issuer, the age, this audience and the nonce the app drew).
      ...(env.APPLE_APP_BUNDLE_ID
        ? { audience: [credentials.clientId, env.APPLE_APP_BUNDLE_ID] }
        : {}),
      disableIdTokenSignIn: !env.APPLE_APP_BUNDLE_ID,
    },
  }
}

/** Apple posts its answer from its own origin (`form_post`): the one origin added for it. */
export const APPLE_ORIGIN = 'https://appleid.apple.com'
