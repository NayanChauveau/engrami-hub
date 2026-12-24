import type { Payload, PayloadRequest } from 'payload'

/**
 * The drizzle database to query: the one of `req`'s transaction when it has one, otherwise
 * Payload's own. Stores call it for each statement, as the transaction may start after them.
 */
export async function transactionDb(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): Promise<typeof payload.db.drizzle> {
  const transaction = req?.transactionID === undefined ? undefined : await req.transactionID
  const session: unknown =
    transaction === undefined ? undefined : Reflect.get(Object(payload.db.sessions), transaction)
  return (
    (Reflect.get(Object(session), 'db') as typeof payload.db.drizzle | undefined) ??
    payload.db.drizzle
  )
}
