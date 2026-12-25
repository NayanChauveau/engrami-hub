import type { Payload, PayloadRequest } from 'payload'

/**
 * The drizzle database to query: the one of `req`'s transaction when it has one, otherwise
 * Payload's own. Stores call it for each statement, as the transaction may start after them.
 */
export async function transactionDb(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): Promise<typeof payload.db.drizzle> {
  return (await transactionHandle(payload, req)).db
}

/**
 * Like `transactionDb`, and says whether the handle is the one of a transaction that was found:
 * `transactionID` may name a session that is gone, in which case the pool is used and a savepoint
 * would run outside any transaction.
 */
export async function transactionHandle(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): Promise<{ db: typeof payload.db.drizzle; inTransaction: boolean }> {
  const transaction = req?.transactionID === undefined ? undefined : await req.transactionID
  const session: unknown =
    transaction === undefined ? undefined : Reflect.get(Object(payload.db.sessions), transaction)
  const db = Reflect.get(Object(session), 'db') as typeof payload.db.drizzle | undefined
  return db ? { db, inTransaction: true } : { db: payload.db.drizzle, inTransaction: false }
}
