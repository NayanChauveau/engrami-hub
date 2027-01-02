/** The account just opened: its Better Auth id and its email. */
export interface CreatedAccount {
  authUserId: string
  email: string
}

/** What one module adds to the opening of an account (extension `accounts`, key `creation`). */
export interface AccountCreationExtension {
  /**
   * Runs once the account exists, once: joins to it what the module kept for its email before
   * (a guest's rows). Never stops the sign-in. Idempotent.
   */
  afterCreated?(account: CreatedAccount): Promise<void>
  /**
   * CPT-049: one page of the addresses this module still keeps rows for without an account, in
   * lowercase and in order, after `after` (null: from the first), `limit` at most. The sweep opens
   * again, by `afterCreated`, the accounts these addresses now have: an opening that failed, or a
   * row written for the address while its account opened. Without it, the module is not swept.
   */
  waitingEmails?(page: EmailPage): Promise<readonly string[]>
  /**
   * Whether the site refuses to open an account for this address (lowercase), one that has none:
   * no code, no link, no account by a provider. A failure throws, and the sign-in fails with it.
   */
  refuses?(email: string): Promise<boolean>
  /**
   * MOD-020: whether the site refuses this provider's identity (`google`, `apple`… and its subject),
   * the print of a closed account, even behind a new address. Asked each time a provider's identity
   * joins an account. A failure throws, and the sign-in fails with it.
   */
  refusesIdentity?(provider: string, subject: string): Promise<boolean>
  /**
   * CPT-106: whether this module keeps anything for the account (works, sales, messages, a space):
   * the relay account of Apple is joined to another one only when no module keeps anything for it.
   */
  holds?(authUserId: string): Promise<boolean>
}

/** A page of addresses: those after `after` (null: from the first), `limit` at most. */
export interface EmailPage {
  after: string | null
  limit: number
}

/** The accounts these addresses have now (address in lowercase → account id); a failure throws. */
export type AccountsOfEmails = (emails: readonly string[]) => Promise<ReadonlyMap<string, string>>

/** The shape of an `accounts` extension that takes part in the opening of an account. */
export function isAccountCreationExtension(
  value: unknown,
): value is { creation: AccountCreationExtension } {
  if (typeof value !== 'object' || value === null) return false
  const creation: unknown = Reflect.get(value, 'creation')
  return typeof creation === 'object' && creation !== null
}

/** Whether one module refuses to open an account for this address (a closed one). */
export async function refusedByModules(
  extensions: readonly AccountCreationExtension[],
  email: string,
): Promise<boolean> {
  for (const extension of extensions) if (await extension.refuses?.(email)) return true
  return false
}

/** Whether one module refuses this provider's identity (MOD-020: a closed account's print). */
export async function identityRefusedByModules(
  extensions: readonly AccountCreationExtension[],
  provider: string,
  subject: string,
): Promise<boolean> {
  for (const extension of extensions)
    if (await extension.refusesIdentity?.(provider, subject)) return true
  return false
}

/** Whether one module keeps anything for the account (CPT-106: a relay account is then kept). */
export async function heldByModules(
  extensions: readonly AccountCreationExtension[],
  authUserId: string,
): Promise<boolean> {
  for (const extension of extensions) if (await extension.holds?.(authUserId)) return true
  return false
}

/**
 * Once an account is opened: every module joins what it kept for its email. One failure does not
 * stop the others; the run fails at the end if any did (the caller reports it, the sign-in goes on).
 * Without any extension, nothing runs: a site's sign-in is as before.
 */
export async function welcomeAccount(
  extensions: readonly AccountCreationExtension[],
  account: CreatedAccount,
): Promise<void> {
  const failures: unknown[] = []
  for (const extension of extensions)
    try {
      await extension.afterCreated?.(account)
    } catch (error) {
      failures.push(error)
    }
  if (failures.length > 0) throw new AggregateError(failures, 'Account opening incomplete.')
}

/** How many addresses the sweep reads at a time, from a module and from the accounts. */
export const SWEEP_PAGE = 500

/**
 * CPT-049: the accounts whose address still has rows kept without an account are opened again, by
 * the opening's own path (`welcomeAccount`, idempotent). Each module's addresses are read page by
 * page, never all at once; each account is opened once per run. Only rows without an account are
 * read: a deleted account's rows are gone with it, or kept with its id, never joined to a new
 * account. One failure stops neither the other modules nor the other accounts; the run fails at
 * the end if any did. How many accounts were opened again.
 */
export async function sweepOpenings(
  extensions: readonly AccountCreationExtension[],
  accountsOf: AccountsOfEmails,
  limit = SWEEP_PAGE,
): Promise<number> {
  const opened = new Set<string>()
  const failures: unknown[] = []
  for (const extension of extensions) {
    if (!extension.waitingEmails) continue
    let after: string | null = null
    for (;;) {
      const page: readonly string[] = await extension.waitingEmails({ after, limit })
      const last = page.at(-1)
      if (last === undefined) break
      if (after !== null && last <= after) throw new Error('waitingEmails ne suit pas `after`.')
      const accounts = await accountsOf([...new Set(page.map((one) => one.trim().toLowerCase()))])
      for (const [email, authUserId] of accounts) {
        if (opened.has(authUserId)) continue
        opened.add(authUserId)
        try {
          await welcomeAccount(extensions, { authUserId, email })
        } catch (error) {
          failures.push(error)
        }
      }
      if (page.length < limit) break
      after = last
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, 'Account openings swept incomplete.')
  return opened.size
}
