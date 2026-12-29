import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isAccountSessionsExtension,
  lastUseByAccount,
} from '../src/modules/accounts/application/account-sessions'
import {
  purgeExpiredAuthRecords,
  SESSION_RETENTION_DAYS,
  type Auth,
} from '../src/modules/accounts/adapters/better-auth/auth'
import { tellSessionsEnding } from '../src/modules/accounts/server'

const now = new Date('2027-03-01T10:00:00.000Z')

/** A Better Auth whose adapter keeps its calls and answers the sessions given. */
function fakeAuth(sessions: { userId: string; updatedAt: Date | null; createdAt: Date | null }[]) {
  const calls: { method: string; model: string; where: unknown }[] = []
  const adapter = {
    findMany: (args: { model: string; where: unknown }) => {
      calls.push({ method: 'findMany', ...args })
      return Promise.resolve(args.model === 'session' ? sessions : [])
    },
    deleteMany: (args: { model: string; where: unknown }) => {
      calls.push({ method: 'deleteMany', ...args })
      return Promise.resolve(0)
    },
  }
  return { auth: { $context: Promise.resolve({ adapter }) } as unknown as Auth, calls }
}

void test('the last use of the sessions that go, by account: the latest update, else the creation', () => {
  assert.deepEqual(
    lastUseByAccount([
      { userId: 'u1', updatedAt: new Date('2027-01-02'), createdAt: new Date('2027-01-01') },
      { userId: 'u1', updatedAt: null, createdAt: new Date('2027-01-20') },
      { userId: 'u2', updatedAt: '2026-12-01T00:00:00.000Z', createdAt: null },
      { userId: 'u3', updatedAt: null, createdAt: null },
    ]),
    [
      { authUserId: 'u1', at: new Date('2027-01-20') },
      { authUserId: 'u2', at: new Date('2026-12-01T00:00:00.000Z') },
    ],
  )
  assert.equal(
    isAccountSessionsExtension({ sessions: { sessionsEnding: () => Promise.resolve() } }),
    true,
  )
  assert.equal(isAccountSessionsExtension({ sessions: {} }), false)
})

void test('the sessions expired for a month go, after the modules kept the last sign-in; a failure keeps them', async () => {
  const sessions = [
    { userId: 'u1', updatedAt: new Date('2027-01-02'), createdAt: new Date('2027-01-01') },
  ]
  const told: unknown[] = []
  const { auth, calls } = fakeAuth(sessions)
  await purgeExpiredAuthRecords(auth, now, (rows) =>
    tellSessionsEnding(
      [
        {
          sessionsEnding: (ended) => {
            told.push(ended)
            return Promise.resolve()
          },
        },
      ],
      rows,
    ),
  )
  assert.deepEqual(told, [[{ authUserId: 'u1', at: new Date('2027-01-02') }]])
  const cutoff = new Date(now.getTime() - SESSION_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const erased = calls.find((call) => call.method === 'deleteMany' && call.model === 'session')
  assert.deepEqual(erased?.where, [{ field: 'expiresAt', operator: 'lt', value: cutoff }])
  // Told before the erasing.
  assert.ok(
    calls.findIndex((call) => call.method === 'findMany' && call.model === 'session') <
      calls.findIndex((call) => call.method === 'deleteMany' && call.model === 'session'),
  )
  // A module that fails: nothing is erased, the sweep tries again next hour.
  const failing = fakeAuth(sessions)
  await assert.rejects(
    purgeExpiredAuthRecords(failing.auth, now, () => Promise.reject(new Error('down'))),
  )
  assert.equal(
    failing.calls.some((call) => call.method === 'deleteMany' && call.model === 'session'),
    false,
  )
})
