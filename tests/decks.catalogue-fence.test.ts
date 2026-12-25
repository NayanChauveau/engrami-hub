import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Payload, PayloadRequest } from 'payload'
import { payloadCatalogueIndex } from '../src/modules/decks/adapters/payload/catalogue-index'

const textOf = (query: unknown): string =>
  ((query as { queryChunks?: unknown[] }).queryChunks ?? [])
    .map((chunk) =>
      typeof chunk === 'object' && chunk !== null && 'value' in chunk
        ? String(chunk.value)
        : typeof chunk === 'object' && chunk !== null && 'queryChunks' in chunk
          ? textOf(chunk)
          : '',
    )
    .join('')

const recorder = () => {
  const queries: string[] = []
  const handle = {
    execute: (query: unknown) => {
      queries.push(textOf(query))
      return Promise.resolve({ rows: [] })
    },
  }
  return { queries, handle }
}

const upsert = async (session: boolean) => {
  const pool = recorder()
  const transaction = recorder()
  const payload = {
    db: { drizzle: pool.handle, sessions: session ? { tx: { db: transaction.handle } } : {} },
  } as unknown as Payload
  const req = { transactionID: 'tx' } as unknown as Partial<PayloadRequest>
  await payloadCatalogueIndex(payload, req).upsertDeck(1)
  return { pool: pool.queries, transaction: transaction.queries }
}

void test('upsertDeck: a savepoint fences the write, on the transaction, when it is found', async () => {
  const { pool, transaction } = await upsert(true)
  assert.equal(pool.length, 0, 'the pool is not used')
  assert.ok(transaction[0]?.includes('SAVEPOINT'), transaction.join('\n'))
  assert.ok(transaction.at(-1)?.includes('RELEASE SAVEPOINT'), transaction.join('\n'))
})

void test('upsertDeck: no savepoint when transactionID names a session that is gone', async () => {
  const { pool, transaction } = await upsert(false)
  assert.equal(transaction.length, 0)
  assert.ok(pool.length > 0)
  assert.ok(!pool.some((q) => q.includes('SAVEPOINT')), pool.join('\n'))
})
