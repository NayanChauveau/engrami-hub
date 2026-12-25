// Sign-in with Google (refonte du kit, 272): off unless both credentials are set; the address
// Google verified is the only link to an account; nothing else of Google is kept.
import type { OAuth2Tokens } from 'better-auth/oauth2'
import type { GoogleProfile } from 'better-auth/social-providers'

/** The site's Google credentials (optional): both set, or Google sign-in stays off. */
export type GoogleEnv = Readonly<Record<string, string | undefined>> & {
  GOOGLE_CLIENT_ID?: string | undefined
  GOOGLE_CLIENT_SECRET?: string | undefined
  /** The site's app (optional): its iOS and Android clients at Google, for the native sheet. */
  GOOGLE_IOS_CLIENT_ID?: string | undefined
  GOOGLE_ANDROID_CLIENT_ID?: string | undefined
}

/** Google's credentials when both are set; otherwise Google sign-in stays off. */
export function googleCredentials(
  env: GoogleEnv,
): { clientId: string; clientSecret: string } | undefined {
  const clientId = env.GOOGLE_CLIENT_ID || undefined
  const clientSecret = env.GOOGLE_CLIENT_SECRET || undefined
  return clientId && clientSecret ? { clientId, clientSecret } : undefined
}

/**
 * The variable missing when only one of the two is set: a configuration mistake the module logs
 * (by name, never by value), while the site still starts without Google.
 */
export function missingGoogleVariable(env: GoogleEnv): string | undefined {
  if (Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET)) return undefined
  return env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'
}

/** Whether the sign-in page offers Google. */
export function isGoogleEnabled(env: GoogleEnv = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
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
 * Who signed in, from the id token of Google's token response (fetched by Better Auth from
 * Google's token endpoint over TLS, so not re-verified here, as Better Auth's own provider does).
 * Only a verified address is accepted: otherwise `null`, which Better Auth turns into a failed
 * sign-in, so no user is created and no account is linked. The site keeps from Google only its
 * account id and the address: never the name or the picture, blanked in both `user` and `data`.
 * The account id is `data.sub`, read by Better Auth's Google `accountSubject` (in 1.7.25 a
 * provider's `user` carries no id).
 */
export function googleUserInfo(token: OAuth2Tokens): Promise<{
  user: { email: string; name: ''; emailVerified: true }
  data: GoogleProfile
} | null> {
  return Promise.resolve(verifiedGoogleUser(token))
}

function verifiedGoogleUser(token: OAuth2Tokens) {
  const payload = token.idToken ? jwtPayload(token.idToken) : null
  if (!payload) return null
  const { sub, email, email_verified: verified } = payload
  if (typeof sub !== 'string' || !sub || typeof email !== 'string' || !email) return null
  if (verified !== true) return null
  return {
    user: { email, name: '' as const, emailVerified: true as const },
    // Better Auth wants the whole profile (it reads `sub`); the name and picture go blank here too.
    data: {
      ...(payload as unknown as GoogleProfile),
      name: '',
      given_name: '',
      family_name: '',
      picture: '',
    },
  }
}

/** Better Auth's `socialProviders`: Google when its credentials are set, otherwise none. */
export function googleProvider(env: GoogleEnv) {
  const credentials = googleCredentials(env)
  if (!credentials) return {}
  // The app's native sheet (CPT-071) hands the server an id token: accepted only once the app's
  // clients are set, and only one made for the site's own clients (Better Auth checks the
  // signature, the issuer, the age and this audience). The web client stays first: Google's page.
  const app = [env.GOOGLE_IOS_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID].filter((id): id is string =>
    Boolean(id),
  )
  return {
    google: {
      ...credentials,
      ...(app.length > 0 ? { clientId: [credentials.clientId, ...app] } : {}),
      prompt: 'select_account' as const,
      getUserInfo: googleUserInfo,
      disableIdTokenSignIn: app.length === 0,
    },
  }
}

const blankTokens = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
}

type Blanked<T> = Omit<T, keyof typeof blankTokens> & typeof blankTokens

const blank = <T extends object>(account: T): Promise<{ data: Blanked<T> }> =>
  Promise.resolve({ data: { ...account, ...blankTokens } })

/** Nothing uses Google's tokens: the `account` rows never keep them. */
export const blankOAuthTokens = { create: { before: blank }, update: { before: blank } }
