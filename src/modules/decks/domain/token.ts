/** Recognisable by secret scanners. */
export const TOKEN_PREFIX = 'enk_'
/** Short-lived session token minted from a verified GitHub OIDC exchange. */
export const SESSION_TOKEN_PREFIX = 'ens_'
const TOKEN_BYTES = 32
// 32 bytes in base64url without padding: 43 characters.
const TOKEN_FORMAT = /^enk_[A-Za-z0-9_-]{43}$/
const SESSION_TOKEN_FORMAT = /^ens_[A-Za-z0-9_-]{43}$/

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function base64url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const chunk = (a << 16) | (b << 8) | c
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2
    for (let k = 0; k < chars; k++) out += ALPHABET.charAt((chunk >> (18 - 6 * k)) & 63)
  }
  return out
}

/**
 * What is stored in place of a token: the sha256 of the whole token string, in hexadecimal.
 * Injected (node:crypto in composition.ts): the domain imports no runtime module.
 */
export type TokenHasher = (token: string) => string

/** A token of the shape `newPublishToken` produces; anything else is refused without a lookup. */
export const isPublishTokenFormat = (token: string): boolean => TOKEN_FORMAT.test(token)

/** A token of the shape `newPublishToken(…, SESSION_TOKEN_PREFIX)` produces. */
export const isSessionTokenFormat = (token: string): boolean => SESSION_TOKEN_FORMAT.test(token)

/**
 * A new publish token: `enk_` (or the given prefix) and 32 random bytes in base64url. The caller shows `token` once and
 * keeps only `hash`. `random` (secure random bytes) and `hash` are injected: the domain has none.
 */
export function newPublishToken(
  random: (n: number) => Uint8Array,
  hash: TokenHasher,
  prefix: string = TOKEN_PREFIX,
): {
  token: string
  hash: string
} {
  const bytes = random(TOKEN_BYTES)
  if (bytes.length !== TOKEN_BYTES) throw new Error('random must return the requested bytes')
  const token = prefix + base64url(bytes)
  return { token, hash: hash(token) }
}
