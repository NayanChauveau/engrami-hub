/**
 * What a site's modules may add to an account deletion (extension `accounts`, key `deletion`):
 * what still stops it (an order in progress, money still due…), and what to clean once the account
 * is gone (copies of its address kept elsewhere). A site whose modules add nothing deletes as before.
 */

/** One reason the account cannot be deleted yet: a stable code, and what to tell the visitor. */
export interface DeletionBlocker {
  /** Stable, for the clients that word it themselves (a mobile app). */
  code: string
  /** How many of them (orders, works…), when it helps to say so. */
  count?: number
  /** What to settle first, in the visitor's language (the site's own pages show it). */
  message: string
  /** Where the site's account page sends the visitor to settle it, if anywhere… */
  href?: string
  /** …and the words of that link, after the reason… */
  label?: string
  /** …and what follows the link, when the sentence goes on (« pour la régler »). */
  after?: string
}

/** The account being deleted, or just deleted. */
export interface DeletionAccount {
  authUserId: string
  email: string
}

/** What one module adds to the deletion of an account. */
export interface AccountDeletionExtension {
  /** What, in this module, still stops the deletion of this account, worded in `locale`. */
  blockers?(account: DeletionAccount, locale: string): Promise<readonly DeletionBlocker[]>
  /**
   * Runs once nothing stops the deletion, while the account still is: reads what the module must
   * keep of it (a closed account's prints of its ways joined at a provider). A failure stops the
   * deletion: what had to be kept is not lost. Idempotent.
   */
  beforeDeleted?(account: DeletionAccount): Promise<void>
  /**
   * Runs once the account is gone: removes what still holds its address or its id. Never runs on a
   * living account. Idempotent.
   */
  afterDeleted?(account: DeletionAccount): Promise<void>
  /**
   * What « Supprimer mon compte » says of what the deletion erases, in `locale`, when the site
   * keeps something (sales, certificates…); the module's own sentence otherwise.
   */
  intro?(locale: string): string | undefined
}

/** The first sentence a module gives for the deletion's intro, if any. */
export function deletionIntro(
  extensions: readonly AccountDeletionExtension[],
  locale: string,
): string | undefined {
  for (const extension of extensions) {
    const intro = extension.intro?.(locale)
    if (intro) return intro
  }
  return undefined
}

/** The shape of an `accounts` extension that takes part in deletions. */
export function isAccountDeletionExtension(
  value: unknown,
): value is { deletion: AccountDeletionExtension } {
  if (typeof value !== 'object' || value === null) return false
  const deletion: unknown = Reflect.get(value, 'deletion')
  return typeof deletion === 'object' && deletion !== null
}

/** The error code of a refused deletion, the same for the site's pages and the app. */
export const DELETION_BLOCKED = 'ACCOUNT_DELETION_BLOCKED'

/** A deletion refused because something is still in progress. */
export class AccountDeletionBlocked extends Error {
  readonly code = DELETION_BLOCKED
  constructor(readonly blockers: readonly DeletionBlocker[]) {
    super('Account deletion blocked.')
  }
}

/** Every reason, from every module, that stops the deletion of this account. */
export async function deletionBlockers(
  extensions: readonly AccountDeletionExtension[],
  account: DeletionAccount,
  locale: string,
): Promise<DeletionBlocker[]> {
  const found: DeletionBlocker[] = []
  for (const extension of extensions)
    found.push(...((await extension.blockers?.(account, locale)) ?? []))
  return found
}

/** Throws `AccountDeletionBlocked` while anything stops the deletion of this account. */
export async function assertDeletable(
  extensions: readonly AccountDeletionExtension[],
  account: DeletionAccount,
  locale: string,
): Promise<void> {
  const blockers = await deletionBlockers(extensions, account, locale)
  if (blockers.length > 0) throw new AccountDeletionBlocked(blockers)
}

/**
 * Before the account goes, nothing stopping it: each module reads what it keeps of it, in turn; the
 * first failure stops the deletion (its caller deletes nothing).
 */
export async function prepareDeletion(
  extensions: readonly AccountDeletionExtension[],
  account: DeletionAccount,
): Promise<void> {
  for (const extension of extensions) await extension.beforeDeleted?.(account)
}

/**
 * Once the account is gone: every module cleans what still holds its address or id. One failure
 * does not stop the others; the run fails at the end if any did (the caller reports it).
 */
export async function cleanAfterDeletion(
  extensions: readonly AccountDeletionExtension[],
  account: DeletionAccount,
): Promise<void> {
  const failures: unknown[] = []
  for (const extension of extensions)
    try {
      await extension.afterDeleted?.(account)
    } catch (error) {
      failures.push(error)
    }
  if (failures.length > 0) throw new AggregateError(failures, 'Account clean-up incomplete.')
}
