import type { Access, PayloadRequest } from 'payload'
import { totpAccess } from 'payload-totp'

/**
 * The user signed in to the administration collection. Payload sets `collection` on every
 * authenticated user at runtime (it is not typed on `req.user`). Another collection's user, whatever
 * fields it carries, is a visitor: it never reads `role`.
 */
export const isAdminCollectionUser = (user: unknown): boolean =>
  typeof user === 'object' && user !== null && 'collection' in user && user.collection === 'users'

const hasAdminRole = (user: unknown): boolean =>
  isAdminCollectionUser(user) && typeof user === 'object' && user !== null && 'role' in user
    ? user.role === 'admin'
    : false

/**
 * Fail closed: a Local API caller passing `user` with `overrideAccess: false` must set
 * `collection: 'users'` (Payload sets it itself on real sessions), or it is not an administrator.
 */
export const isAdmin = (req: PayloadRequest): boolean => hasAdminRole(req.user)
export const adminOnly: Access = ({ req }) => isAdmin(req)
export const publicRead: Access = () => true

/**
 * Strategy that authenticated the request. Payload sets `_strategy` on the user at runtime but
 * does not type it on `req.user`; payload-totp sets it to `totp` once the session entered a code.
 */
export function authStrategy(user: unknown): string | undefined {
  if (typeof user !== 'object' || user === null || !('_strategy' in user)) return undefined
  return typeof user._strategy === 'string' ? user._strategy : undefined
}

/** The account has a TOTP secret (virtual field set by payload-totp on the authenticated user). */
export const hasStoredSecret = (user: unknown): boolean =>
  typeof user === 'object' && user !== null && 'hasTotp' in user && user.hasTotp === true

/**
 * An administrator whose session passed the second factor, whatever the plugin settings: the TOTP
 * strategy, and a secret still on the account (an old TOTP cookie of a reset account is no proof).
 */
const isTotpVerifiedUser = (user: unknown): boolean =>
  hasAdminRole(user) && authStrategy(user) === 'totp' && hasStoredSecret(user)

export const isTotpVerifiedAdmin = (req: PayloadRequest): boolean => isTotpVerifiedUser(req.user)

/**
 * A session that sees the real site during maintenance: an administrator (of the users collection,
 * never another collection's user) whose session entered its TOTP code, or any administrator
 * when the second factor is off.
 */
export function canSeeThroughMaintenance(user: unknown, totpIsDisabled: boolean): boolean {
  // A password alone is not enough: only a session that entered its TOTP code sees the shop.
  return isTotpVerifiedUser(user) || (hasAdminRole(user) && totpIsDisabled)
}

// The « Comptes de test » list, pure, for the server and the administration's page alike
// (erreur-comptes-test-cote-client).
export { testerEmails, testerListProblem, tidyTesterList } from '@/core/domain/tester-list'

/**
 * A visitor's session that uses the site during maintenance, to test it before it opens: its account
 * is in the « Comptes de test » list. The email is the account's, read from the session a strategy
 * verified (never a header or a field the client sends); an administrator is not a visitor.
 */
export function canTestDuringMaintenance(user: unknown, testers: ReadonlySet<string>): boolean {
  if (typeof user !== 'object' || user === null || isAdminCollectionUser(user)) return false
  if (!('collection' in user) || typeof user.collection !== 'string') return false
  const email = 'email' in user && typeof user.email === 'string' ? user.email : ''
  return email !== '' && testers.has(email.trim().toLowerCase())
}

const pluginDisabled = (req: PayloadRequest): boolean => {
  const custom: unknown = req.payload.config.custom
  if (typeof custom !== 'object' || custom === null || !('totp' in custom)) return false
  const totp: unknown = custom.totp
  if (typeof totp !== 'object' || totp === null || !('pluginOptions' in totp)) return false
  const options: unknown = totp.pluginOptions
  return typeof options === 'object' && options !== null && 'disabled' in options
    ? options.disabled === true
    : false
}

/**
 * Same rule as the collections wrapped by payload-totp (an administrator, a code entered in this
 * session), plus a secret still on the account. For what the plugin wrapper does not reach (jobs,
 * custom endpoints). Transparent when the plugin is disabled, which only the test suite and the
 * local administrator of `pnpm dev:setup` can do (see src/core/admin/totp.ts).
 */
const verifiedAdminAccess = totpAccess(adminOnly)
export async function isVerifiedAdmin(req: PayloadRequest): Promise<boolean> {
  if ((await verifiedAdminAccess({ req })) !== true) return false
  return pluginDisabled(req) || hasStoredSecret(req.user)
}

/**
 * Public on the pages, never in the API: the site's own server rendering (a Local API call,
 * `overrideAccess: false` included) and an administrator past the second factor read it; an
 * anonymous REST or GraphQL call does not. For what a page shows in a form address harvesters
 * cannot read (the contact address, split by src/core/ui/ContactEmail.tsx) but the JSON of the
 * API would serve whole.
 */
export const serverOrVerifiedAdmin = async ({ req }: { req: PayloadRequest }): Promise<boolean> =>
  req.payloadAPI === 'local' || (await isVerifiedAdmin(req))
