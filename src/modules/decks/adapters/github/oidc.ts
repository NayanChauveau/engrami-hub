import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto'
import type { OidcRefusal, OidcVerifier } from '../../application/ports'

/** GitHub Actions' OIDC issuer: `iss` must be exactly this. */
export const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com'
/** Where the issuer publishes its signing keys. */
export const GITHUB_OIDC_JWKS_URL = `${GITHUB_OIDC_ISSUER}/.well-known/jwks`

/** Leeway on `exp`, `nbf` and `iat`, in seconds. */
const LEEWAY_S = 60
/** A JWKS refetch (for an unknown `kid`) happens at most once in this many milliseconds. */
const REFETCH_INTERVAL_MS = 60_000
/** Longer than any GitHub token; the exchange body is capped at 16 KiB anyway. */
const MAX_TOKEN_LENGTH = 16_384
const MIN_MODULUS_BITS = 2048
/**
 * Headers that carry a key or a key source of the sender's choosing, or demand extensions. `x5t`
 * (a thumbprint, which GitHub sends on every token) names no key and is ignored: the key is the
 * JWKS's by `kid`.
 */
const FORBIDDEN_HEADERS = ['jwk', 'jku', 'x5u', 'x5c', 'crit'] as const
const BASE64URL = /^[A-Za-z0-9_-]+$/

type Verdict = Awaited<ReturnType<OidcVerifier['verify']>>
const refuse = (reason: OidcRefusal): Verdict => ({ ok: false, reason })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Strict base64url (no padding, no other alphabet) decoded, or null. */
const decodeSegment = (segment: string): Buffer | null => {
  if (!BASE64URL.test(segment) || segment.length % 4 === 1) return null
  return Buffer.from(segment, 'base64url')
}

const parseJsonObject = (bytes: Buffer): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

/** The RS256 signing keys of a JWKS document, by `kid`; keys that do not qualify are skipped. */
const signingKeys = (document: unknown): Map<string, KeyObject> => {
  const keys = new Map<string, KeyObject>()
  if (!isRecord(document) || !Array.isArray(document['keys'])) return keys
  for (const jwk of document['keys']) {
    if (!isRecord(jwk) || jwk['kty'] !== 'RSA') continue
    if (typeof jwk['kid'] !== 'string' || jwk['kid'] === '') continue
    if (jwk['use'] !== undefined && jwk['use'] !== 'sig') continue
    if (jwk['alg'] !== undefined && jwk['alg'] !== 'RS256') continue
    if (typeof jwk['n'] !== 'string' || typeof jwk['e'] !== 'string') continue
    try {
      // Only the public members: a private JWK published by mistake is still read as public.
      const key = createPublicKey({ key: { kty: 'RSA', n: jwk['n'], e: jwk['e'] }, format: 'jwk' })
      const bits = key.asymmetricKeyDetails?.modulusLength ?? 0
      if (key.asymmetricKeyType === 'rsa' && bits >= MIN_MODULUS_BITS) keys.set(jwk['kid'], key)
    } catch {
      // An unparsable key is skipped.
    }
  }
  return keys
}

/** `exp`, `nbf` and `iat` as numbers (`nbf` optional), or null when one is missing or not a number. */
const timeClaims = (payload: Record<string, unknown>) => {
  const { exp, nbf, iat } = payload as { exp?: unknown; nbf?: unknown; iat?: unknown }
  const isTime = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)
  if (!isTime(exp) || !isTime(iat)) return null
  if (nbf !== undefined && !isTime(nbf)) return null
  return { exp, iat, nbf: nbf ?? null }
}

/**
 * Verifies GitHub Actions OIDC tokens: RS256 only, signed by a key of the issuer's JWKS, `iss`
 * exactly the issuer, `aud` the given audience, within 60 s of leeway. The keys are cached by `kid`;
 * an unknown `kid` refetches the JWKS, at most once a minute. `now` is in milliseconds.
 */
export const githubOidcVerifier = (options: {
  audience: string
  fetchJwks: () => Promise<unknown>
  now: () => number
}): OidcVerifier => {
  const { audience, fetchJwks, now } = options
  let keys = new Map<string, KeyObject>()
  let lastFetchAt: number | null = null
  let inFlight: Promise<void> | null = null

  /** Fetches the JWKS unless one was fetched less than a minute ago; failures keep the cache. */
  const refresh = (): Promise<void> => {
    if (inFlight) return inFlight
    const at = now()
    if (lastFetchAt !== null && at - lastFetchAt < REFETCH_INTERVAL_MS) return Promise.resolve()
    lastFetchAt = at
    const run = async () => {
      try {
        const fetched = signingKeys(await fetchJwks())
        if (fetched.size > 0) keys = fetched
      } catch {
        // Unreachable or invalid: the cached keys stay.
      }
    }
    // `.finally` runs after this assignment even when `fetchJwks` throws synchronously.
    const pending = run().finally(() => {
      inFlight = null
    })
    inFlight = pending
    return pending
  }

  const keyFor = async (kid: string): Promise<KeyObject | OidcRefusal> => {
    if (!keys.has(kid)) await refresh()
    const key = keys.get(kid)
    if (key) return key
    return keys.size === 0 ? 'unavailable' : 'signature'
  }

  const check = async (jwt: unknown): Promise<Verdict> => {
    if (typeof jwt !== 'string' || jwt.length > MAX_TOKEN_LENGTH) return refuse('malformed')
    const parts = jwt.split('.')
    if (parts.length !== 3) return refuse('malformed')
    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string]
    const headerBytes = decodeSegment(headerPart)
    const payloadBytes = decodeSegment(payloadPart)
    if (!headerBytes || !payloadBytes) return refuse('malformed')
    const signature = signaturePart === '' ? Buffer.alloc(0) : decodeSegment(signaturePart)
    if (!signature) return refuse('malformed')
    const header = parseJsonObject(headerBytes)
    if (!header) return refuse('malformed')

    // The header, before any key lookup: RS256 only, a kid, nothing that names a key.
    if (header['alg'] !== 'RS256') return refuse('signature')
    if (FORBIDDEN_HEADERS.some((name) => Object.hasOwn(header, name))) return refuse('signature')
    const kid = header['kid']
    if (typeof kid !== 'string' || kid === '') return refuse('signature')
    if (signature.length === 0) return refuse('signature')

    const key = await keyFor(kid)
    if (typeof key === 'string') return refuse(key)
    const signed = Buffer.from(`${headerPart}.${payloadPart}`, 'ascii')
    if (!verifySignature('RSA-SHA256', signed, key, signature)) return refuse('signature')

    // Signed by the issuer from here on; the claims are read only now.
    const payload = parseJsonObject(payloadBytes)
    if (!payload) return refuse('malformed')
    if (payload['iss'] !== GITHUB_OIDC_ISSUER) return refuse('issuer')
    const aud = payload['aud']
    const forUs = aud === audience || (Array.isArray(aud) && aud.includes(audience))
    if (!forUs) return refuse('audience')
    const times = timeClaims(payload)
    if (!times) return refuse('malformed')
    const nowS = now() / 1000
    if (nowS - LEEWAY_S > times.exp) return refuse('expired')
    if (times.nbf !== null && times.nbf > nowS + LEEWAY_S) return refuse('expired')
    if (times.iat > nowS + LEEWAY_S) return refuse('expired')
    return { ok: true, payload }
  }

  return {
    async verify(jwt) {
      try {
        return await check(jwt)
      } catch {
        // Fail closed on anything unforeseen (a throwing clock, a crypto error).
        return refuse('signature')
      }
    },
  }
}
