import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AccountDeletionBlocked,
  DELETION_BLOCKED,
  assertDeletable,
  cleanAfterDeletion,
  deletionBlockers,
  deletionIntro,
  isAccountDeletionExtension,
  prepareDeletion,
  type AccountDeletionExtension,
} from '../src/modules/accounts/application/deletion-guard'
import { visitorDeletion } from '../src/modules/accounts/application/delete-account'
import { refusedDeletion } from '../src/modules/accounts/adapters/http/deletion-guard'
import { present } from './support/present'

const account = { authUserId: 'u1', email: 'camille@exemple.fr' }

void test('without any extension, nothing blocks and nothing is cleaned: the deletion runs as before', async () => {
  assert.deepEqual(await deletionBlockers([], account, 'fr'), [])
  await assertDeletable([], account, 'fr')
  await cleanAfterDeletion([], account)
})

void test('every module says what blocks, in the visitor language; one blocker refuses the deletion', async () => {
  const sales: AccountDeletionExtension = {
    blockers: (_account, locale) =>
      Promise.resolve([{ code: 'sale-in-progress', count: 2, message: `${locale}: 2 ventes` }]),
  }
  const quiet: AccountDeletionExtension = { blockers: () => Promise.resolve([]) }
  assert.deepEqual(await deletionBlockers([sales, quiet], account, 'en'), [
    { code: 'sale-in-progress', count: 2, message: 'en: 2 ventes' },
  ])
  const refused = await assertDeletable([sales, quiet], account, 'fr').then(
    () => null,
    (error: unknown) => error,
  )
  assert.ok(refused instanceof AccountDeletionBlocked)
  assert.equal(refused.code, DELETION_BLOCKED)
  assert.deepEqual(
    refused.blockers.map((blocker) => blocker.code),
    ['sale-in-progress'],
  )
})

void test('after the deletion every module cleans, even past one that fails, then the run fails', async () => {
  const cleaned: string[] = []
  const clean = (name: string): AccountDeletionExtension => ({
    afterDeleted: ({ authUserId, email }) => {
      cleaned.push(`${name}:${authUserId}:${email}`)
      return Promise.resolve()
    },
  })
  const failing: AccountDeletionExtension = {
    afterDeleted: () => Promise.reject(new Error('database unavailable')),
  }
  await assert.rejects(
    cleanAfterDeletion([clean('push'), failing, clean('sales')], account),
    AggregateError,
  )
  assert.deepEqual(cleaned, ['push:u1:camille@exemple.fr', 'sales:u1:camille@exemple.fr'])
})

void test('K3l: before the deletion each module reads what it keeps, while the account still is; a failure stops it', async () => {
  const steps: string[] = []
  const keep = (name: string): AccountDeletionExtension => ({
    beforeDeleted: ({ authUserId }) => {
      steps.push(`${name}:${authUserId}`)
      return Promise.resolve()
    },
  })
  await prepareDeletion([keep('moderation'), {}, keep('push')], account)
  assert.deepEqual(steps, ['moderation:u1', 'push:u1'])
  // What a module must keep before the account goes (a closed account's prints): not kept, nothing deleted.
  const failing: AccountDeletionExtension = {
    beforeDeleted: () => Promise.reject(new Error('database unavailable')),
  }
  await assert.rejects(prepareDeletion([failing, keep('after')], account), /database unavailable/)
  assert.deepEqual(steps, ['moderation:u1', 'push:u1'])
})

void test('K3l: a visitor’s own deletion: nothing stops it, then the modules read what they keep, then the customer goes', async () => {
  const steps: string[] = []
  const records = {
    removeCustomer: (id: string) => {
      steps.push(`customer:${id}`)
      return Promise.resolve()
    },
  } as unknown as Parameters<typeof visitorDeletion>[0]
  const moderation: AccountDeletionExtension = {
    blockers: () => {
      steps.push('blockers')
      return Promise.resolve([])
    },
    beforeDeleted: () => {
      steps.push('before')
      return Promise.resolve()
    },
  }
  await visitorDeletion(records, () => undefined, [moderation]).beforeUserDeleted(account)
  assert.deepEqual(steps, ['blockers', 'before', 'customer:u1'])
})

void test('an accounts extension takes part in deletions only with a `deletion` object', () => {
  assert.equal(isAccountDeletionExtension({ deletion: {} }), true)
  assert.equal(isAccountDeletionExtension({ deletion: null }), false)
  assert.equal(isAccountDeletionExtension({ other: 1 }), false)
  assert.equal(isAccountDeletionExtension(null), false)
})

const signedIn = { authUserId: 'u1', email: 'camille@exemple.fr' }
const guard = (blockers: readonly { code: string; message: string }[], session = signedIn) => ({
  signedIn: () => Promise.resolve(session),
  blockers: (_account: unknown, locale: string) =>
    Promise.resolve(
      blockers.map((blocker) => ({ ...blocker, message: `${locale}:${blocker.message}` })),
    ),
  locale: (callbackURL: string | null) => (callbackURL?.startsWith('/en') ? 'en' : 'fr'),
  accountPath: (locale: string) => `/${locale}/compte`,
})
const ask = (body: unknown = { callbackURL: '/en/compte' }) =>
  new Request('https://shop.example/api/auth/delete-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
const link = new Request(
  'https://shop.example/api/auth/delete-user/callback?token=t&callbackURL=%2Ffr%2Fcompte%2Fsupprime',
)

void test('CPT-015: a deletion asked for while something blocks gets 409 and the reasons, in the page language; no email', async () => {
  const refused = present(
    await refusedDeletion(ask(), guard([{ code: 'payout-due', message: 'payout' }])),
  )
  assert.equal(refused.status, 409)
  assert.match(present(refused.headers.get('cache-control')), /no-store/)
  assert.deepEqual(await refused.json(), {
    code: DELETION_BLOCKED,
    message: 'Account deletion blocked',
    blockers: [{ code: 'payout-due', message: 'en:payout' }],
  })
  // From the app, with the token of the link: refused the same way, the token left unused.
  assert.equal(
    (await refusedDeletion(ask({ token: 't' }), guard([{ code: 'x', message: 'x' }])))?.status,
    409,
  )
})

void test('CPT-015: a deletion link opened while something blocks lands on the account page, unused', async () => {
  const refused = present(await refusedDeletion(link, guard([{ code: 'retention', message: 'r' }])))
  assert.equal(refused.status, 302)
  assert.equal(refused.headers.get('location'), '/fr/compte?error=deletion_blocked')
})

void test('CPT-015: nothing blocks, no session, or another request: Better Auth answers as before', async () => {
  assert.equal(await refusedDeletion(ask(), guard([])), undefined)
  assert.equal(await refusedDeletion(link, guard([])), undefined)
  assert.equal(
    await refusedDeletion(ask(), {
      ...guard([{ code: 'x', message: 'x' }]),
      signedIn: () => Promise.resolve(null),
    }),
    undefined,
  )
  assert.equal(
    await refusedDeletion(
      new Request('https://shop.example/api/auth/get-session'),
      guard([{ code: 'x', message: 'x' }]),
    ),
    undefined,
  )
})

void test('the deletion intro is the first one a module words; none keeps the module sentence', () => {
  assert.equal(deletionIntro([], 'fr'), undefined)
  assert.equal(
    deletionIntro([{}, { intro: (locale) => `${locale}: les ventes restent` }], 'fr'),
    'fr: les ventes restent',
  )
})
