/** What the module keeps of a code (application/step-up.ts, StoredStepUp; repeated: this bridge imports nothing of the module). */
interface StoredStepUp {
  digest: string
  wrong: number
  expiresAt: Date
}

/** The module's StepUpStore, structurally. */
interface StepUpStore {
  put(key: string, stored: StoredStepUp): Promise<void>
  read(key: string): Promise<StoredStepUp | null>
  countWrong(key: string, wrong: number): Promise<void>
  consume(key: string): Promise<boolean>
  remove(key: string): Promise<void>
}

/** The part of Better Auth's internal adapter the codes use: its `verification` table. */
export interface VerificationRows {
  createVerificationValue(data: {
    identifier: string
    value: string
    expiresAt: Date
  }): Promise<unknown>
  findVerificationValue(
    identifier: string,
  ): Promise<{ value: string; expiresAt: Date | string } | null>
  updateVerificationByIdentifier(identifier: string, data: { value: string }): Promise<unknown>
  consumeVerificationValue(identifier: string): Promise<unknown>
  deleteVerificationByIdentifier(identifier: string): Promise<void>
}

/** The row's value: the digest and the wrong tries, as JSON (never the code). */
const encode = (stored: Pick<StoredStepUp, 'digest' | 'wrong'>) =>
  JSON.stringify({ digest: stored.digest, wrong: stored.wrong })

function decode(row: { value: string; expiresAt: Date | string }): StoredStepUp | null {
  try {
    const value: unknown = JSON.parse(row.value)
    const digest: unknown = typeof value === 'object' && value ? Reflect.get(value, 'digest') : null
    const wrong: unknown = typeof value === 'object' && value ? Reflect.get(value, 'wrong') : null
    if (typeof digest !== 'string' || typeof wrong !== 'number') return null
    return { digest, wrong, expiresAt: new Date(row.expiresAt) }
  } catch {
    return null
  }
}

/**
 * Codes kept in Better Auth's `verification` table, under their own identifiers (`step-up:…`),
 * which no route of Better Auth reads, sends or overwrites. Only this file knows where they live.
 */
export function verificationStepUpStore(rows: () => Promise<VerificationRows>): StepUpStore {
  return {
    async put(key, stored) {
      const table = await rows()
      await table.deleteVerificationByIdentifier(key)
      await table.createVerificationValue({
        identifier: key,
        value: encode(stored),
        expiresAt: stored.expiresAt,
      })
    },
    async read(key) {
      const row = await (await rows()).findVerificationValue(key)
      return row ? decode(row) : null
    },
    async countWrong(key, wrong) {
      const table = await rows()
      const row = await table.findVerificationValue(key)
      const stored = row ? decode(row) : null
      if (stored)
        await table.updateVerificationByIdentifier(key, { value: encode({ ...stored, wrong }) })
    },
    async consume(key) {
      return (await (await rows()).consumeVerificationValue(key)) !== null
    },
    async remove(key) {
      await (await rows()).deleteVerificationByIdentifier(key)
    },
  }
}
