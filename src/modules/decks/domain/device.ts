import { newPublishToken, type TokenHasher } from './token'

export const DEVICE_AUTH_TTL_SECONDS = 600
export const DEVICE_AUTH_INTERVAL_SECONDS = 5
export const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const DEVICE_TOKEN_PREFIX = 'ena_'

export function newUserCode(random: (bytes: number) => Uint8Array): string {
  let code = ''
  const ceiling = 256 - (256 % USER_CODE_ALPHABET.length)
  while (code.length < 8) {
    const bytes = random(8)
    if (bytes.length !== 8) throw new Error('random must return the requested bytes')
    for (const byte of bytes) {
      if (byte < ceiling) code += USER_CODE_ALPHABET.charAt(byte % USER_CODE_ALPHABET.length)
      if (code.length === 8) break
    }
  }
  return code
}
export const formatUserCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`
export function parseUserCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, '').toUpperCase()
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(code) ? code : null
}
export const isDeviceToken = (value: string): boolean => /^ena_[A-Za-z0-9_-]{43}$/.test(value)
export function newDeviceCode(
  random: (n: number) => Uint8Array,
  hash: TokenHasher,
): { code: string; hash: string } {
  const code = newPublishToken(random, hash).token.slice(4)
  return { code, hash: hash(code) }
}
export function newDeviceToken(
  random: (n: number) => Uint8Array,
  hash: TokenHasher,
): { token: string; hash: string } {
  const token = DEVICE_TOKEN_PREFIX + newDeviceCode(random, hash).code
  return { token, hash: hash(token) }
}
export function cleanDeviceName(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const name = input
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .trim()
  return name.length > 0 && Array.from(name).length <= 80 ? name : null
}
