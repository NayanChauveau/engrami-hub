import { randomBytes } from 'node:crypto'

/**
 * The id of a new account (and of every row of the `auth` schema): a UUID v7 the kit draws
 * itself, not the library's own (connexion pour 5 ans, doc 71). The account's id is the key of the
 * person in every module (`authUserId`, rule 8 ter): drawing it here keeps it the same the day the
 * library changes. Ordered by time (the first 48 bits are the milliseconds), so an index stays
 * compact. Accounts opened before keep their ids: both are text.
 */
export function accountId(now: number = Date.now(), random: Buffer = randomBytes(10)): string {
  const bytes = Buffer.alloc(16)
  bytes.writeUIntBE(Math.trunc(now), 0, 6)
  random.copy(bytes, 6, 0, 10)
  // Version 7 in the high nibble of byte 6, variant 10 in the two high bits of byte 8 (RFC 9562).
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A UUID v7 as accountId draws it (lower case, version 7, variant 10). */
export const isAccountId = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
