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
  authUserRecord,
  authUsersById,
  authLastSessionUses,
  authSignInByCode,
  demoDeletionToken,
  demoSignInCode,
  findOrCreateAuthUser,
  authStanding,
  type AccountStanding,
  existingAuthUsers,
  purgeExpiredAuthRecords,
  relayLimiter,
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
  prepareDeletion,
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
  heldByModules,
  identityRefusedByModules,
  isAccountCreationExtension,
  refusedByModules,
  sweepOpenings,
  welcomeAccount,
  type AccountCreationExtension,
} from './application/account-creation'
import { requestLocale, requestSignInLink } from './application/sign-in-link'
import { checkStepUp, issueStepUp, type StepUpOutcome } from './application/step-up'
import { passkeyOfferDueFor, passkeyRules } from './application/passkeys'
import { stepUpCrypto } from './adapters/crypto/step-up-code'
import { verificationStepUpStore } from './adapters/better-auth/step-up-store'
import { accountId } from './adapters/crypto/account-id'
import { openMethods, type SignInMethodId } from './application/sign-in-methods'
import {
  isAccountSessionsExtension,
  lastUseByAccount,
  type AccountSessionsExtension,
} from './application/account-sessions'
import { deletedPath, signInPath, type SignInMethod } from './paths'
import { mobileScheme } from '@/core/mobile-scheme'
import { sessionDurations, sessionPolicy } from './application/session-policy'
import {
  isAccountSecurityExtension,
  isSecurityEventKind,
  tellSecurityEvent,
  type AccountSecurityExtension,
  type SecurityEvent,
} from './application/security-events'
import {
  closeAllSessionRows,
  closeSessionRow,
  liveSessionRows,
  recordSecurityEvent,
  securityEventRows,
  type DeviceSession,
  type SecurityEventRecord,
} from './adapters/better-auth/devices'

import { ensureCustomer as ensureCustomerDocument } from './adapters/payload/strategy'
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

/**
 * An account by its id: its id, its address, its name (null when left empty) and when it opened,
 * now; null once deleted. The door the site's modules use, never Better Auth itself (doc 71,
 * cliquet `auth` of module-boundaries).
 * @public for the site's modules.
 */
export async function accountById(authUserId: string): Promise<{
  authUserId: string
  email: string
  name: string | null
  createdAt: Date
} | null> {
  const record = await authUserRecord(getAuth(), authUserId)
  return record ? { authUserId, ...record } : null
}

/**
 * These accounts now, by their id: address, name (null when left empty), when they opened; read
 * together (pages of 500), a deleted account absent. The door for a page of people (a team, the
 * recipients of a notice), never Better Auth itself (doc 71).
 * @public for the site's modules.
 */
export function accountsById(
  authUserIds: readonly string[],
): Promise<Map<string, { email: string; name: string | null; createdAt: Date }>> {
  return authUsersById(getAuth(), authUserIds)
}

/**
 * The accounts these addresses have now (address in lowercase → account id), read together: for
 * people a module knows only by their address, as accountIdByEmail (same reserve, rule 8 ter).
 * @public for the site's modules.
 */
export function accountIdsByEmail(emails: readonly string[]): Promise<Map<string, string>> {
  return authUsersByEmail(getAuth(), emails)
}

/**
 * When each of these accounts last used a session, read together; an account without a session
 * left is absent (the sweep's erased sessions are kept by the site, `sessions` extension). For a
 * purge that asks who has been away for long (doc 71: never Better Auth's tables directly).
 * @public for the site's modules.
 */
export function lastSessionUses(authUserIds: readonly string[]): Promise<Map<string, Date>> {
  return authLastSessionUses(getAuth(), authUserIds)
}

/**
 * The account of an address, or one opened for it now (signed in by code; the address confirmed
 * only when said), for a person who acts before signing in (a monthly support paid by email).
 * Opening it attaches at once what was kept for the address to the account's id, in one place
 * (accountOpened, rule 8 ter; reserve of accountIdByEmail).
 * @public for the site's modules.
 */
export async function openAccountFor(
  payload: Payload,
  person: { email: string; name: string; verified?: boolean },
): Promise<{ authUserId: string; opened: boolean }> {
  const found = await findOrCreateAuthUser(getAuth(), {
    ...person,
    verified: person.verified ?? false,
  })
  if (found.created) {
    const email = person.email.trim().toLowerCase()
    await ensureCustomerDocument({ id: found.id, email }, payload)
    await accountOpened({ authUserId: found.id, email })
  }
  return { authUserId: found.id, opened: found.created }
}

/**
 * Signs in with the code sent to this address, for a page that signs in while it acts (taking an
 * offer): the account and the cookie of its session. A wrong or expired code throws.
 * @public for the site's modules.
 */
export function signInWithCode(
  email: string,
  code: string,
  headers: Headers,
): Promise<{ authUserId: string; email: string; setCookie: string | null }> {
  return authSignInByCode(getAuth(), email, code, headers)
}

/**
 * The demo's accounts (doc 71): one opened for this address, its address confirmed, with its
 * customer, never welcomed (no email, nothing attached). Demo and test data only.
 * @public for the demo.
 */
export async function createAccountForDemo(
  payload: Payload,
  person: { email: string; name: string },
): Promise<{ authUserId: string }> {
  const found = await findOrCreateAuthUser(getAuth(), { ...person, verified: true })
  await ensureCustomerDocument({ id: found.id, email: person.email.trim().toLowerCase() }, payload)
  return { authUserId: found.id }
}

/** A sign-in code for a demo account, as the email would bring it, never sent. @public for the demo. */
export const signInCodeForDemo = (email: string): Promise<string> =>
  demoSignInCode(getAuth(), email)

/** The token a deletion email would bring, for a demo account. @public for the demo. */
export const deletionTokenForDemo = (email: string): Promise<string> =>
  demoDeletionToken(getAuth(), email)

/** The key of the confirmation codes' digests: the auth secret, under its own label. */
function stepUpSecret(env: NodeJS.ProcessEnv = process.env): string {
  return `step-up:${resolveAuthSecret(env) ?? 'step-up-development-key'}`
}

const stepUpDeps = () => ({
  store: verificationStepUpStore(async () => (await getAuth().$context).internalAdapter),
  ...stepUpCrypto(stepUpSecret()),
  now: () => new Date(),
})

/**
 * Confirmation codes (doc 71): a six-digit code bound to an account and a purpose (`payout`,
 * `naming`, `passkey`…), and to one gesture when given a subject (`<structure>/<member>`: the code
 * of one gesture fails for another), valid ten minutes, three tries, used once, only a digest
 * kept. It never signs in. The module that asks sends it (its own email, its own words), then checks it.
 * @public for the site's modules.
 */
export const stepUp = {
  issue: (authUserId: string, purpose: string, subject?: string): Promise<string> =>
    issueStepUp(stepUpDeps(), authUserId, purpose, subject),
  check: (
    authUserId: string,
    purpose: string,
    code: string,
    subject?: string,
  ): Promise<StepUpOutcome> => checkStepUp(stepUpDeps(), authUserId, purpose, code, subject),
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
    const extensions = deletionExtensions(await sitePayload())
    try {
      await assertDeletable(extensions, account, site.identity.defaultLocale)
    } catch (error) {
      if (!(error instanceof AccountDeletionBlocked)) throw error
      const reasons = error.blockers.map((blocker) => blocker.message).join(' ')
      throw new APIError(`Suppression refusée : ${reasons}`, 409, undefined, true)
    }
    // K3l: each module reads what it keeps of the account while it still is.
    await prepareDeletion(extensions, account)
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

/** The site's session policy (CPT-102): its durations, its app's scheme, its name. */
export function siteSessionPolicy() {
  return sessionPolicy(sessionDurations(site.modules.accounts?.sessions), {
    mobileScheme: mobileScheme(),
    appName: site.identity.displayName,
  })
}

/** The modules told of each security event (extension `accounts`, key `security`). */
export function securityExtensions(payload: Payload): AccountSecurityExtension[] {
  return extensionsOf(payload, 'accounts', isAccountSecurityExtension).map(
    (entry) => entry.security,
  )
}

/** Every module hears of an event of the journal; one that fails is reported. */
async function securityEventHeard(event: SecurityEventRecord & { notice: boolean }): Promise<void> {
  const { kind } = event
  if (!isSecurityEventKind(kind)) return
  await tellSecurityEvent(securityExtensions(await sitePayload()), { ...event, kind }, (error) => {
    logger.error(
      { err: error, authUserId: event.authUserId, kind: event.kind },
      'Avis de sécurité non transmis',
    )
  })
}

/** CPT-103: the live sessions of an account, the one of `currentSessionId` first. */
export async function sessionsOf(
  authUserId: string,
  currentSessionId: string | null = null,
): Promise<DeviceSession[]> {
  const { adapter } = await getAuth().$context
  return liveSessionRows(adapter, authUserId, currentSessionId, new Date())
}

/** CPT-104: closes one session of the account (never another's); whether one went. */
export async function closeSession(authUserId: string, sessionId: string): Promise<boolean> {
  const { adapter } = await getAuth().$context
  const closed = await closeSessionRow(adapter, authUserId, sessionId)
  if (closed) await securityEvents.record({ authUserId, kind: 'session.closed', at: new Date() })
  return closed
}

/** CPT-104: closes every session of the account, but `keepSessionId`; how many went. */
export async function closeAllSessions(
  authUserId: string,
  keepSessionId?: string,
): Promise<number> {
  const { adapter } = await getAuth().$context
  const closed = await closeAllSessionRows(adapter, authUserId, keepSessionId)
  await securityEvents.record({ authUserId, kind: 'sessions.closed_all', at: new Date() })
  return closed
}

/**
 * The security journal of the accounts (doc 71): a module records what happened outside Better
 * Auth (a passkey removed, a sign-in refused), and the administration reads an account's.
 */
export const securityEvents = {
  record: async (event: SecurityEvent): Promise<void> => {
    const { adapter } = await getAuth().$context
    await recordSecurityEvent(adapter, event, { told: securityEventHeard })
  },
  of: async (authUserId: string) => {
    const { adapter } = await getAuth().$context
    return securityEventRows(adapter, authUserId)
  },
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
 *
 * The only door by address (doc 71, choice of the 00 of 31 December 2026, to be reviewed by the
 * porteur), reserved for a person a module knows only by an address, without an account yet: an
 * invitation, a buyer, a support. Once the account opens, its rows are attached to the account's
 * id, in one place, and read by that id from then on (rule 8 ter): never a person who has an
 * account filed or read by their address.
 * @public for the site's modules, under this reserve.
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
      // A closed account's print of a provider's identity joins nothing, even behind a new address (MOD-020).
      refusesIdentity: async (provider, subject) =>
        identityRefusedByModules(creationExtensions(await sitePayload()), provider, subject),
      // CPT-106: the relay codes counted by the relay account; a relay account that holds something stays.
      relayAllows: relayLimiter(),
      relayHolds: async (relayUserId) =>
        heldByModules(creationExtensions(await sitePayload()), relayUserId),
      // The relay account of Apple, joined to the one of the real address: its customer goes (CPT-073).
      afterRelayLinked: async ({ from }) => deleteCustomer(await sitePayload(), from),
      reviewAccount: reviewAccountOn(site) ? reviewAccountGate : noReviewAccount,
      // B4: wrong codes across the site, past the hour's alert: the error tracking tells the team.
      codesWave: (failures) => {
        logger.error({ failures }, 'Codes de connexion : trop d’échecs sur le site en une heure.')
      },
      // The security journal: each event to the site's modules, which send the notices (CPT-101, CPT-107).
      securityEventTold: securityEventHeard,
      securityEventFailed: (error) => {
        logger.error({ err: error }, 'Journal de sécurité non écrit')
      },
      // Passkeys (CPT-098 to CPT-101): the module's rules, and its confirmation code by email.
      passkeys: passkeyRules(stepUpDeps, emails, locales),
    },
    authBaseURL(process.env),
    // Every new account (and row) gets the kit's own UUID v7 (doc 71).
    {
      mobileScheme: mobileScheme(),
      generateId: () => accountId(),
      // Only the ways the site opened (CPT-097): a closed one has no route.
      methods: openSignInMethods(),
      // CPT-102: the app's and the site's lengths (modules.accounts.sessions), the device's label.
      sessions: siteSessionPolicy(),
      // CPT-101: the name the device shows when a passkey is added.
      siteName: site.identity.displayName,
    },
  ))
}

/**
 * The signed-in visitor of a page request. The session is read, never extended: a page cannot set
 * the cookie that goes with it (the account page extends it through Better Auth's own route).
 */
/**
 * The ways open on this site, in the order of its sign-in screen (CPT-097): those listed in
 * site.config.json (else the default ones) whose credentials are set; the code by email always.
 * @public for the site's screens.
 */
export function openSignInMethods(env: NodeJS.ProcessEnv = process.env): SignInMethodId[] {
  return openMethods(site.modules.accounts?.methods, (method) =>
    method === 'google' ? isGoogleEnabled(env) : method === 'apple' ? isAppleEnabled(env) : true,
  )
}

/** Whether the sign-in page offers Google: open on the site, both credentials set (CPT-071, CPT-097). */
export const googleSignIn = (): boolean => openSignInMethods().includes('google')

/** Whether the sign-in page offers Apple: open on the site, its four variables set (CPT-071, CPT-097). */
export const appleSignIn = (): boolean => openSignInMethods().includes('apple')

/**
 * The providers' identities joined to an account (`google`, `apple`… and the subject there), never
 * the code by email: what a module keeps as a print when the account is closed (MOD-020).
 * @public for the site's modules.
 */
export async function linkedIdentities(
  authUserId: string,
): Promise<{ provider: string; subject: string }[]> {
  const accounts = await (await getAuth().$context).internalAdapter.findAccounts(authUserId)
  return accounts
    .filter((account) => account.providerId !== 'credential')
    .map((account) => ({ provider: account.providerId, subject: account.accountId }))
}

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

/** Whether the site opens passkeys (CPT-097, CPT-099). @public for the site's screens. */
export const passkeySignIn = (): boolean => openSignInMethods().includes('passkey')

/**
 * CPT-098: « Se connecter avec Face ID la prochaine fois ? » is due on « Mon compte » just after a
 * sign-in: where the site opens passkeys, for a session opened less than ten minutes ago (the
 * device then adds one without a code, CPT-101). Whether this device was asked is its own.
 * @public for the site's screens.
 */
export async function passkeyOfferDue(headers: Headers): Promise<boolean> {
  if (!passkeySignIn()) return false
  const session = await getAuth().api.getSession({ headers, query: { disableRefresh: true } })
  return passkeyOfferDueFor(true, session?.session, new Date())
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
