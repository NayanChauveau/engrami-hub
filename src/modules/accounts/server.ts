import { APIError as BetterAuthError } from 'better-auth/api'
import { APIError, getPayload, type Payload } from 'payload'
import { logger } from '@/core/logger'
import { extensionsOf } from '@/core/modules/resolve'
import { devOrigin, site } from '@/core/site'
import { isLocale, type Locale } from '@/core/i18n/locales'
import {
  closeAuthPool,
  createAuth,
  deleteAuthUser,
  authUsersByEmail,
  authUserEmail,
  authStanding,
  type AccountStanding,
  existingAuthUsers,
  purgeExpiredAuthRecords,
  type Auth,
  noReviewAccount,
  type ReviewAccountGate,
} from './adapters/better-auth/auth'
import { reviewAccountOn } from './review-account-switch'
import { resolveAuthSecret } from './adapters/better-auth/secret'
import { isGoogleEnabled, missingGoogleVariable } from './adapters/better-auth/google'
import { isAppleEnabled, missingAppleVariables } from './adapters/better-auth/apple'
import { relayPending } from './adapters/better-auth/apple-relay'
import { readReviewAccount, reviewCodeMatches } from './review-account'
import { accountEmails } from './adapters/email/account-emails'
import { customersCreatedBefore, deleteCustomer } from './adapters/payload/Customers'
import {
  requestDeletionLink,
  sweepOrphanCustomers,
  visitorDeletion,
  type AccountRecords,
  type DeletionReport,
} from './application/delete-account'
import {
  isLivePaymentsExtension,
  isReviewAddress,
  normalizeEmail,
  realMoneyTaken,
  reviewCodeAccepted,
} from './application/review-account'
import {
  AccountDeletionBlocked,
  DELETION_BLOCKED,
  assertDeletable,
  cleanAfterDeletion,
  deletionBlockers,
  deletionIntro,
  isAccountDeletionExtension,
  type AccountDeletionExtension,
  type DeletionAccount,
  type DeletionBlocker,
} from './application/deletion-guard'
import { accountFacts, isAccountPageExtension, type AccountFacts } from './application/account-page'
import {
  isAccountCreationExtension,
  refusedByModules,
  sweepOpenings,
  welcomeAccount,
  type AccountCreationExtension,
} from './application/account-creation'
import { requestLocale, requestSignInLink } from './application/sign-in-link'
import {
  isAccountSessionsExtension,
  lastUseByAccount,
  type AccountSessionsExtension,
} from './application/account-sessions'
import { deletedPath, signInPath, type SignInMethod } from './paths'
import { mobileScheme } from '@/core/mobile-scheme'

export { ensureCustomer } from './adapters/payload/strategy'
export { testMailboxFile } from './adapters/email/account-emails'

let instance: Auth | undefined

/** The site's Payload, imported on use: the Payload config imports this module, hence this file. */
async function sitePayload(): Promise<Payload> {
  const { default: config } = await import('@payload-config')
  return getPayload({ config })
}

/** Both halves of a visitor account: the Better Auth user and the `customers` document. */
export function accountRecords(payload: Payload): AccountRecords {
  return {
    removeAuthUser: (authUserId) => deleteAuthUser(getAuth(), authUserId),
    removeCustomer: (authUserId) => deleteCustomer(payload, authUserId),
    customersCreatedBefore: (cutoff, page) => customersCreatedBefore(payload, cutoff, page),
    existingAuthUsers: (authUserIds) => existingAuthUsers(getAuth(), authUserIds),
  }
}

/** Which of these Better Auth ids still have an account (the others were deleted). */
export function existingAccounts(authUserIds: readonly string[]): Promise<Set<string>> {
  return existingAuthUsers(getAuth(), authUserIds)
}

/**
 * The email of an account, read from its Better Auth id at the moment it serves (an email to send,
 * a receipt), never stored: a module keeps the account id, and its address follows the account.
 * Null for a deleted account; the caller says what an email without an address does.
 * @public for the site's modules (an email to an account they know by its id).
 */
export async function accountEmail(authUserId: string): Promise<string | null> {
  return authUserEmail(getAuth(), authUserId)
}

/** An incomplete deletion, for the operator: the Better Auth id, never the address. */
export const reportDeletion: DeletionReport = ({ step, authUserId, error }) => {
  logger.error({ err: error, authUserId, step }, 'Suppression de compte incomplète')
}

/** What the site's modules add to an account deletion (extension `accounts`, key `deletion`). */
export function deletionExtensions(payload: Payload): AccountDeletionExtension[] {
  return extensionsOf(payload, 'accounts', isAccountDeletionExtension).map(
    (entry) => entry.deletion,
  )
}

/** The modules told of an account's sessions before they go (extension `accounts`, key `sessions`). */
export function sessionsExtensions(payload: Payload): AccountSessionsExtension[] {
  return extensionsOf(payload, 'accounts', isAccountSessionsExtension).map(
    (entry) => entry.sessions,
  )
}

/** Every module hears of the last use of each account's sessions that go; one failure keeps them. */
export async function tellSessionsEnding(
  extensions: readonly AccountSessionsExtension[],
  sessions: readonly { userId: string; updatedAt: Date | null; createdAt: Date | null }[],
): Promise<void> {
  const ended = lastUseByAccount(sessions)
  for (const extension of extensions) await extension.sessionsEnding(ended)
}

/** What the site's modules add to the opening of an account (extension `accounts`, key `creation`). */
export function creationExtensions(payload: Payload): AccountCreationExtension[] {
  return extensionsOf(payload, 'accounts', isAccountCreationExtension).map(
    (entry) => entry.creation,
  )
}

/**
 * Once an account is opened: the modules join to it what they kept for its email. A failure is
 * reported, never stops the sign-in; the modules' work is idempotent.
 */
export async function accountOpened(account: { authUserId: string; email: string }) {
  const extensions = creationExtensions(await sitePayload())
  if (extensions.length === 0) return
  try {
    await welcomeAccount(extensions, account)
  } catch (error) {
    logger.error({ err: error, authUserId: account.authUserId }, 'Ouverture de compte incomplète')
  }
}

/** What still stops the deletion of this account, worded in `locale`. */
export async function accountDeletionBlockers(
  account: DeletionAccount,
  locale: string,
): Promise<DeletionBlocker[]> {
  return deletionBlockers(deletionExtensions(await sitePayload()), account, locale)
}

/** What the site's modules know of the signed-in account, for « Mon compte » (CPT-017). */
export async function accountPageFacts(account: DeletionAccount): Promise<AccountFacts> {
  const payload = await sitePayload()
  return accountFacts(
    extensionsOf(payload, 'accounts', isAccountPageExtension).map((entry) => entry.page),
    account,
  )
}

/** What « Supprimer mon compte » says the deletion erases, when a module of the site words it. */
export async function accountDeletionIntro(locale: string): Promise<string | undefined> {
  return deletionIntro(deletionExtensions(await sitePayload()), locale)
}

/** The signed-in account of a request (id and address), without extending its session. */
export async function signedInAccount(headers: Headers): Promise<DeletionAccount | null> {
  const session = await getAuth().api.getSession({ headers, query: { disableRefresh: true } })
  return session ? { authUserId: session.user.id, email: session.user.email } : null
}

/** A refused deletion, as Better Auth answers it: 409, with the reasons. */
const asBetterAuthError = (error: unknown) =>
  error instanceof AccountDeletionBlocked
    ? new BetterAuthError('CONFLICT', {
        code: DELETION_BLOCKED,
        message: 'Account deletion blocked',
        blockers: error.blockers,
      })
    : error

/** A deletion from the administration: the same guard, then the same clean-up. */
export const adminDeletion = {
  before: async (account: DeletionAccount) => {
    try {
      await assertDeletable(
        deletionExtensions(await sitePayload()),
        account,
        site.identity.defaultLocale,
      )
    } catch (error) {
      if (!(error instanceof AccountDeletionBlocked)) throw error
      const reasons = error.blockers.map((blocker) => blocker.message).join(' ')
      throw new APIError(`Suppression refusée : ${reasons}`, 409, undefined, true)
    }
  },
  after: async (account: DeletionAccount) => {
    try {
      await cleanAfterDeletion(deletionExtensions(await sitePayload()), account)
    } catch (error) {
      reportDeletion({ step: 'after-user-deleted-clean', authUserId: account.authUserId, error })
      throw error
    }
  },
}

/**
 * The scheduled orphan sweep (`accounts-orphan-sweep` task): expired Better Auth records first
 * (sign-in links that were never opened, old rate limit rows), then the orphan customers.
 */
export async function sweepOrphans(payload: Payload, now = new Date()) {
  // The sessions expired for a month go; each module keeps the last sign-in it needs first.
  await purgeExpiredAuthRecords(getAuth(), now, (sessions) =>
    tellSessionsEnding(sessionsExtensions(payload), sessions),
  )
  const swept = await sweepOrphanCustomers(accountRecords(payload), reportDeletion, now)
  await sweepAccountOpenings(payload)
  return swept
}

/**
 * CPT-049: every hour, the accounts whose address still has rows kept without one are opened
 * again (an opening that failed, or a row written while the account opened). A failure is
 * reported, then fails the task, which Payload retries.
 */
export async function sweepAccountOpenings(payload: Payload): Promise<number> {
  try {
    return await sweepOpenings(creationExtensions(payload), (emails) =>
      authUsersByEmail(getAuth(), emails),
    )
  } catch (error) {
    logger.error({ err: error }, 'Rattachement de comptes incomplet')
    throw error
  }
}

/**
 * The origin of Better Auth's links and its trusted origin: the site's public one, with the same
 * local fallback as Payload's `serverURL` outside production (where `APP_URL` is required).
 */
export function authBaseURL(env: {
  APP_URL?: string | undefined
  NODE_ENV?: string | undefined
}): string | undefined {
  return env.APP_URL || (env.NODE_ENV === 'production' ? undefined : devOrigin)
}

/**
 * The key of the review code's HMAC: the auth secret (required in production). Outside production
 * without one, a fixed development key, as Better Auth itself falls back to its own.
 */
export function reviewSecret(env: NodeJS.ProcessEnv = process.env): string {
  return resolveAuthSecret(env) ?? 'review-account-development-key'
}

/** Whether a payment module of the site takes real money now (core extension `live-payments`). */
export function realMoney(payload: Payload, env: NodeJS.ProcessEnv = process.env): boolean {
  return realMoneyTaken(extensionsOf(payload, 'live-payments', isLivePaymentsExtension), env)
}

/** Closes every session of the visitor account of this address, if there is one. */
export async function closeAccountSessions(email: string): Promise<void> {
  const { adapter } = await getAuth().$context
  const user = await adapter.findOne<{ id: string }>({
    model: 'user',
    where: [{ field: 'email', value: normalizeEmail(email) }],
  })
  if (user)
    await adapter.deleteMany({ model: 'session', where: [{ field: 'userId', value: user.id }] })
}

/**
 * The review account as Better Auth sees it, read from the administration on each request. A
 * failure to read it closes it (never the other addresses): logged without the address or the code.
 */
export const reviewAccountGate: ReviewAccountGate = {
  isReviewAddress: async (email) => {
    try {
      return isReviewAddress(await readReviewAccount(await sitePayload()), email)
    } catch (error) {
      logger.error({ err: error }, 'Compte de démonstration illisible')
      return false
    }
  },
  acceptsCode: async (email, code) => {
    try {
      const payload = await sitePayload()
      return reviewCodeAccepted({
        settings: await readReviewAccount(payload),
        matches: reviewCodeMatches(reviewSecret()),
        email,
        code,
        now: new Date(),
        refused: realMoney(payload),
      })
    } catch (error) {
      logger.error({ err: error }, 'Compte de démonstration illisible')
      return false
    }
  },
}

/**
 * The language a request asks for, among the site's (its `Accept-Language`, which a site's app
 * sends), the site default otherwise: for an email that answers it, with no page to read it from.
 * @public for a site's own emails (an app's request has no page to read the language from).
 */
export function requestLanguage(headers: Headers): Locale {
  const locale = requestLocale(headers.get('accept-language'), {
    locales: site.identity.locales,
    defaultLocale: site.identity.defaultLocale,
  })
  return isLocale(locale) ? locale : 'fr'
}

/**
 * The account that has this email now, or null. A failing read throws: « no account » would
 * file a person who has an account by their email.
 */
export async function accountIdByEmail(email: string): Promise<string | null> {
  const found = await (
    await getAuth().$context
  ).internalAdapter.findUserByEmail(email.trim().toLowerCase())
  return found?.user.id ?? null
}

/** The one Better Auth instance of the process, created on first use, with the site's emails. */
export function getAuth(): Auth {
  if (instance) return instance
  // Only one of Google's two variables: a mistake told by its name, the site starting without it.
  const missing = missingGoogleVariable(process.env)
  if (missing)
    logger.warn({ missing }, 'Connexion Google désactivée : il manque une des deux variables.')
  const appleMissing = missingAppleVariables(process.env)
  if (appleMissing.length > 0)
    logger.warn(
      { missing: appleMissing },
      'Connexion Apple désactivée : il manque une partie de ses quatre variables.',
    )
  const emails = accountEmails({ journal: sitePayload })
  const locales = { locales: site.identity.locales, defaultLocale: site.identity.defaultLocale }
  const deletion = async () => {
    const payload = await sitePayload()
    return visitorDeletion(
      accountRecords(payload),
      reportDeletion,
      deletionExtensions(payload),
      site.identity.defaultLocale,
    )
  }
  return (instance = createAuth(
    {
      // An app types the code: no page to read the language from, the one its request asks for.
      sendSignInCode: ({ email, otp, acceptLanguage }) =>
        emails.sendSignInCode({
          to: email,
          locale: requestLocale(acceptLanguage, locales),
          code: otp,
        }),
      sendMagicLink: ({ email, url }) =>
        requestSignInLink({ email, url }, emails, { ...locales, signInPath }),
      sendDeletionLink: ({ user, url }) =>
        requestDeletionLink({ email: user.email, url }, emails, { ...locales, deletedPath }),
      beforeUserDeleted: async (user) => {
        try {
          await (await deletion()).beforeUserDeleted({ authUserId: user.id, email: user.email })
        } catch (error) {
          throw asBetterAuthError(error)
        }
      },
      afterUserDeleted: async (user) =>
        (await deletion()).afterUserDeleted({ authUserId: user.id, email: user.email }),
      afterUserCreated: (user) => accountOpened({ authUserId: user.id, email: user.email }),
      // An address a module refuses (a closed account) opens nothing.
      refusesNewAccount: async (email) =>
        refusedByModules(creationExtensions(await sitePayload()), email),
      // The relay account of Apple, joined to the one of the real address: its customer goes (CPT-073).
      afterRelayLinked: async ({ from }) => deleteCustomer(await sitePayload(), from),
      reviewAccount: reviewAccountOn(site) ? reviewAccountGate : noReviewAccount,
      // B4: wrong codes across the site, past the hour's alert: the error tracking tells the team.
      codesWave: (failures) => {
        logger.error({ failures }, 'Codes de connexion : trop d’échecs sur le site en une heure.')
      },
    },
    authBaseURL(process.env),
    { mobileScheme: mobileScheme() },
  ))
}

/**
 * The signed-in visitor of a page request. The session is read, never extended: a page cannot set
 * the cookie that goes with it (the account page extends it through Better Auth's own route).
 */
/** Whether the sign-in page offers Google: the site set both of its credentials (CPT-071). */
export const googleSignIn = (): boolean => isGoogleEnabled(process.env)

/** Whether the sign-in page offers Apple: the site set its four variables (CPT-071). */
export const appleSignIn = (): boolean => isAppleEnabled(process.env)

/**
 * Whether « Mon compte » asks « Vous avez déjà un compte ? » (CPT-073): the visitor just opened an
 * account with Apple behind a relay address, and signs in with nothing else.
 */
export async function appleRelayQuestion(headers: Headers): Promise<boolean> {
  if (!appleSignIn()) return false
  const auth = getAuth()
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  if (!session) return false
  const accounts = await auth.api.listUserAccounts({ headers })
  return relayPending(
    { email: session.user.email, createdAt: new Date(session.user.createdAt) },
    accounts.map((account) => account.providerId),
    new Date(),
  )
}

/** The signed-in visitor's ways to sign in, for « Mon compte » (CPT-075); the email comes first. */
export async function signInMethods(headers: Headers): Promise<SignInMethod[]> {
  const linked = new Set(
    (await getAuth().api.listUserAccounts({ headers })).map((account) => account.providerId),
  )
  return ['email', ...(['google', 'apple'] as const).filter((provider) => linked.has(provider))]
}

/**
 * The signed-in account as a guard reads it: its id, its age and whether its email is confirmed
 * (an action that waits for an account a few days old, or a confirmed email). Null signed out.
 * @public for the site's modules (a guard before an action of a signed-in person).
 */
export async function signedInStanding(headers: Headers): Promise<AccountStanding | null> {
  return authStanding(getAuth(), headers)
}

export async function visitorSession(headers: Headers): Promise<{ email: string } | null> {
  const session = await getAuth().api.getSession({ headers, query: { disableRefresh: true } })
  return session ? { email: session.user.email } : null
}

/** Forgets the instance and releases its pool (scripts and tests that must exit). */
export async function closeAuth(): Promise<void> {
  instance = undefined
  await closeAuthPool()
}
