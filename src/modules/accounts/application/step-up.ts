/**
 * A confirmation code (« step-up », doc 71 of the cadrage): a one-time code that proves, at a given
 * moment, that the person holds the address of an account, for one purpose (confirm a payout,
 * accept a naming, add a passkey). It never opens a session, and a sign-in code never confirms
 * anything: they are kept apart. A code is bound to one account (by its id, never its address,
 * rule 8 ter) and to one purpose: the code of one purpose fails for another, and for another
 * account. Only a keyed digest is kept.
 */
export const STEP_UP_CODE = { length: 6, ttlSeconds: 600, attempts: 3 } as const

/** What a check answers: right (and used up), wrong (tries left), or no longer valid. */
export type StepUpOutcome = 'ok' | 'wrong' | 'expired'

/** A purpose: a short name in lower case (`payout`, `naming`, `passkey`). */
export const isStepUpPurpose = (purpose: string): boolean => /^[a-z][a-z-]{1,30}$/.test(purpose)

/** What the store keeps of a code: its digest and the wrong tries so far, until it expires. */
export interface StoredStepUp {
  digest: string
  wrong: number
  expiresAt: Date
}

/** Where codes are kept, under one key per account and purpose (an adapter of the module). */
export interface StepUpStore {
  /** Keeps this code, replacing the one the key had. */
  put(key: string, stored: StoredStepUp): Promise<void>
  read(key: string): Promise<StoredStepUp | null>
  /** Counts one more wrong try. */
  countWrong(key: string, wrong: number): Promise<void>
  /** Takes the code out, once: true for the one caller that took it (a right code is used once). */
  consume(key: string): Promise<boolean>
  remove(key: string): Promise<void>
}

/**
 * What a code confirms, when it is one gesture among many (name this member of this structure):
 * ids joined by slashes, never an address (rule 8 ter). The code of one gesture fails for another.
 */
export const isStepUpSubject = (subject: string): boolean =>
  /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(subject) && subject.length <= 160

/** The store key of an account's code for a purpose, and for one gesture when it has a subject. */
export function stepUpKey(purpose: string, authUserId: string, subject?: string): string {
  if (!isStepUpPurpose(purpose)) throw new Error(`Invalid step-up purpose: ${purpose}`)
  if (!authUserId) throw new Error('A step-up code needs an account.')
  if (subject === undefined) return `step-up:${purpose}:${authUserId}`
  if (!isStepUpSubject(subject)) throw new Error(`Invalid step-up subject: ${subject}`)
  return `step-up:${purpose}:${authUserId}:${subject}`
}

/**
 * What the codes need from outside (adapters/crypto/step-up-code.ts, the store's adapter, the
 * clock): the module's rules stay here, pure.
 */
export interface StepUpDeps {
  store: StepUpStore
  /** The keyed digest of a code, bound to its key: a copied digest serves no other account. */
  digest: (key: string, code: string) => string
  /** Two digests compared in constant time. */
  same: (a: string, b: string) => boolean
  /** A new code of STEP_UP_CODE.length digits, from the system's random source. */
  draw: () => string
  now: () => Date
}

/** A new code for this account and purpose, valid ten minutes; the one it had stops working. */
export async function issueStepUp(
  deps: StepUpDeps,
  authUserId: string,
  purpose: string,
  subject?: string,
): Promise<string> {
  const key = stepUpKey(purpose, authUserId, subject)
  const code = deps.draw()
  const now = deps.now()
  await deps.store.put(key, {
    digest: deps.digest(key, code),
    wrong: 0,
    expiresAt: new Date(now.getTime() + STEP_UP_CODE.ttlSeconds * 1000),
  })
  return code
}

/**
 * Checks a code. Right: used up at once (a second check of the same code says `expired`). Wrong:
 * one try fewer; the third wrong try ends the code. Past its ten minutes, or none: `expired`.
 */
export async function checkStepUp(
  deps: StepUpDeps,
  authUserId: string,
  purpose: string,
  code: string,
  subject?: string,
): Promise<StepUpOutcome> {
  const key = stepUpKey(purpose, authUserId, subject)
  const stored = await deps.store.read(key)
  const now = deps.now()
  if (
    !stored ||
    stored.expiresAt.getTime() <= now.getTime() ||
    stored.wrong >= STEP_UP_CODE.attempts
  ) {
    if (stored) await deps.store.remove(key)
    return 'expired'
  }
  if (/^\d+$/.test(code) && deps.same(deps.digest(key, code), stored.digest))
    return (await deps.store.consume(key)) ? 'ok' : 'expired'
  const wrong = stored.wrong + 1
  if (wrong >= STEP_UP_CODE.attempts) {
    await deps.store.remove(key)
    return 'expired'
  }
  await deps.store.countWrong(key, wrong)
  return 'wrong'
}

/**
 * The gesture a right code opens, kept a moment (CPT-101, K4): once the code is typed, the next
 * step (the system's sheet of a passkey) may follow within the code's ten minutes, for this
 * account and this subject (the session that typed it): a sheet cancelled is tried again without
 * a new code. Nothing of the code is kept.
 */
export async function grantStepUp(
  deps: Pick<StepUpDeps, 'store' | 'now'>,
  authUserId: string,
  purpose: string,
  subject: string,
): Promise<void> {
  const key = stepUpKey(`${purpose}-granted`, authUserId, subject)
  await deps.store.put(key, {
    digest: 'granted',
    wrong: 0,
    expiresAt: new Date(deps.now().getTime() + STEP_UP_CODE.ttlSeconds * 1000),
  })
}

/** Whether a right code opened this gesture, within its ten minutes; a past one goes. */
export async function heldStepUpGrant(
  deps: Pick<StepUpDeps, 'store' | 'now'>,
  authUserId: string,
  purpose: string,
  subject: string,
): Promise<boolean> {
  const key = stepUpKey(`${purpose}-granted`, authUserId, subject)
  const stored = await deps.store.read(key)
  if (!stored) return false
  if (stored.expiresAt.getTime() > deps.now().getTime()) return true
  await deps.store.remove(key)
  return false
}
