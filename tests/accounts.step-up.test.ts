// Confirmation codes and account ids (connexion pour 5 ans, doc 71, série K1): a confirmation code
// is bound to one account and one purpose, used once, three tries, ten minutes, only a digest kept,
// and never mixed with a sign-in code; every new row gets the kit's own UUID v7.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { accountId, isAccountId } from '../src/modules/accounts/adapters/crypto/account-id'
import {
  STEP_UP_CODE,
  checkStepUp,
  grantStepUp,
  heldStepUpGrant,
  issueStepUp,
  stepUpKey,
  type StepUpDeps,
  type StepUpStore,
  type StoredStepUp,
} from '../src/modules/accounts/application/step-up'
import {
  drawStepUpCode,
  stepUpCrypto,
  stepUpDigest,
} from '../src/modules/accounts/adapters/crypto/step-up-code'
import { verificationStepUpStore } from '../src/modules/accounts/adapters/better-auth/step-up-store'
import {
  getAuthOptions,
  placeholderSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'

/** An in-memory store, as the verification table keeps the codes. */
function memoryStore(): StepUpStore & { rows: Map<string, StoredStepUp> } {
  const rows = new Map<string, StoredStepUp>()
  return {
    rows,
    put: async (key, stored) => void rows.set(key, { ...stored }),
    read: async (key) => rows.get(key) ?? null,
    countWrong: async (key, wrong) => {
      const row = rows.get(key)
      if (row) rows.set(key, { ...row, wrong })
    },
    consume: async (key) => rows.delete(key),
    remove: async (key) => void rows.delete(key),
  }
}

function deps(at = new Date('2027-01-04T10:00:00Z')) {
  const store = memoryStore()
  const clock = { now: at }
  const value: StepUpDeps & { store: typeof store } = {
    store,
    ...stepUpCrypto('test-secret'),
    now: () => clock.now,
  }
  return { deps: value, clock, store }
}

void test('K1 : un code de confirmation sert une fois, pour son compte et son but', async () => {
  const { deps: d } = deps()
  const code = await issueStepUp(d, 'compte-a', 'payout')
  assert.match(code, /^\d{6}$/)
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', code), 'ok')
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', code), 'expired')
})

void test('K1 : le code d’un but ne vaut pas pour un autre, ni pour un autre compte', async () => {
  const { deps: d } = deps()
  const naming = await issueStepUp(d, 'compte-a', 'naming')
  await issueStepUp(d, 'compte-a', 'payout')
  // Le code de « Nommer responsable » ne confirme pas un versement (les deux partageaient l'OTP).
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', naming), 'wrong')
  assert.equal(await checkStepUp(d, 'compte-b', 'naming', naming), 'expired')
  assert.equal(await checkStepUp(d, 'compte-a', 'naming', naming), 'ok')
})

void test('K1 : trois essais faux finissent le code, même le bon ensuite', async () => {
  const { deps: d } = deps()
  const code = await issueStepUp(d, 'compte-a', 'payout')
  const wrong = code === '000000' ? '111111' : '000000'
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', wrong), 'wrong')
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', wrong), 'wrong')
  assert.equal(STEP_UP_CODE.attempts, 3)
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', wrong), 'expired')
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', code), 'expired')
})

void test('K1 : passé dix minutes, le code ne vaut plus ; un nouveau code remplace l’ancien', async () => {
  const { deps: d, clock } = deps()
  const first = await issueStepUp(d, 'compte-a', 'passkey')
  const second = await issueStepUp(d, 'compte-a', 'passkey')
  if (first !== second) assert.equal(await checkStepUp(d, 'compte-a', 'passkey', first), 'wrong')
  clock.now = new Date(clock.now.getTime() + STEP_UP_CODE.ttlSeconds * 1000)
  assert.equal(await checkStepUp(d, 'compte-a', 'passkey', second), 'expired')
})

void test('K1 : seul un condensé à clé est gardé, lié au compte et au but', async () => {
  const { deps: d, store } = deps()
  const code = await issueStepUp(d, 'compte-a', 'payout')
  const row = store.rows.get(stepUpKey('payout', 'compte-a'))
  assert.ok(row)
  assert.ok(!row.digest.includes(code))
  const digest = stepUpDigest('test-secret')
  assert.notEqual(
    digest(stepUpKey('payout', 'compte-a'), code),
    digest(stepUpKey('payout', 'compte-b'), code),
  )
  assert.notEqual(stepUpDigest('autre-secret')(stepUpKey('payout', 'compte-a'), code), row.digest)
  assert.throws(() => stepUpKey('Payout!', 'compte-a'))
  assert.throws(() => stepUpKey('payout', ''))
})

void test('K1 : les codes vivent dans la table verification de Better Auth, sous step-up:…', async () => {
  const rows = new Map<string, { value: string; expiresAt: Date }>()
  const table = {
    createVerificationValue: async (data: { identifier: string; value: string; expiresAt: Date }) =>
      void rows.set(data.identifier, { value: data.value, expiresAt: data.expiresAt }),
    findVerificationValue: async (identifier: string) => rows.get(identifier) ?? null,
    updateVerificationByIdentifier: async (identifier: string, data: { value: string }) => {
      const row = rows.get(identifier)
      if (row) rows.set(identifier, { ...row, value: data.value })
    },
    consumeVerificationValue: async (identifier: string) => {
      const row = rows.get(identifier) ?? null
      rows.delete(identifier)
      return row
    },
    deleteVerificationByIdentifier: async (identifier: string) => void rows.delete(identifier),
  }
  const d: StepUpDeps = {
    store: verificationStepUpStore(async () => table),
    ...stepUpCrypto('test-secret'),
    now: () => new Date(),
  }
  const code = await issueStepUp(d, 'compte-a', 'payout')
  assert.deepEqual([...rows.keys()], ['step-up:payout:compte-a'])
  assert.ok(!rows.get('step-up:payout:compte-a')?.value.includes(code))
  const wrong = code === '000000' ? '111111' : '000000'
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', wrong), 'wrong')
  assert.equal(await checkStepUp(d, 'compte-a', 'payout', code), 'ok')
  assert.equal(rows.size, 0)
})

void test('K1 : un identifiant de compte est un UUID v7 tiré par le kit, rangé dans le temps', () => {
  const early = accountId(Date.UTC(2027, 0, 4), Buffer.alloc(10, 0xff))
  const late = accountId(Date.UTC(2027, 0, 5), Buffer.alloc(10, 0))
  assert.ok(isAccountId(early))
  assert.ok(isAccountId(late))
  assert.ok(early < late)
  assert.ok(isAccountId(accountId()))
  assert.notEqual(accountId(), accountId())
  assert.equal(isAccountId('0b1d2c3e-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), false)
})

void test('K1 : Better Auth reçoit l’identifiant du kit pour chaque ligne nouvelle', () => {
  // The options read `DATABASE_URL` for their pool, which never connects here.
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  const options = getAuthOptions(placeholderSenders, 'https://exemple.test', {
    generateId: () => accountId(),
  })
  const generate = options.advanced.database?.generateId
  assert.ok(typeof generate === 'function')
  const id = generate()
  assert.ok(typeof id === 'string' && isAccountId(id))
  // Le module donne son identifiant à l'instance du site.
  assert.match(
    readFileSync('src/modules/accounts/server.ts', 'utf8'),
    /generateId: \(\) => accountId\(\)/,
  )
})

void test('K1 : un code tiré a toujours ses six chiffres, zéros de tête compris', () => {
  assert.equal(
    drawStepUpCode(() => 42),
    '000042',
  )
  assert.equal(
    drawStepUpCode(() => 999_999),
    '999999',
  )
  assert.match(drawStepUpCode(), /^\d{6}$/)
})

void test('K3e : un code lié à un geste ne vaut que pour ce geste, et deux gestes ne se remplacent pas', async () => {
  const { deps: d } = deps()
  const karim = await issueStepUp(d, 'compte-a', 'naming', 'org-1/membre-2')
  const lea = await issueStepUp(d, 'compte-a', 'naming', 'org-1/membre-3')
  // Le code de Karim ne nomme personne d'autre, ni sans geste.
  assert.equal(await checkStepUp(d, 'compte-a', 'naming', karim, 'org-2/membre-2'), 'expired')
  assert.equal(await checkStepUp(d, 'compte-a', 'naming', karim), 'expired')
  assert.equal(await checkStepUp(d, 'compte-b', 'naming', karim, 'org-1/membre-2'), 'expired')
  assert.equal(await checkStepUp(d, 'compte-a', 'naming', karim, 'org-1/membre-2'), 'ok')
  assert.equal(await checkStepUp(d, 'compte-a', 'naming', lea, 'org-1/membre-3'), 'ok')
  assert.equal(
    stepUpKey('naming', 'compte-a', 'org-1/membre-2'),
    'step-up:naming:compte-a:org-1/membre-2',
  )
  assert.equal(stepUpKey('payout', 'compte-a'), 'step-up:payout:compte-a')
  for (const subject of ['', 'a b', 'org:1', 'x'.repeat(161)])
    assert.throws(() => stepUpKey('naming', 'compte-a', subject), subject)
})

void test('K4 (CPT-101) : le code tapé ouvre l’ajout d’une passkey dix minutes, pour cette session seulement', async () => {
  const { deps: d, clock } = deps()
  assert.equal(await heldStepUpGrant(d, 'compte-a', 'passkey', 'session-1'), false)
  await grantStepUp(d, 'compte-a', 'passkey', 'session-1')
  assert.equal(await heldStepUpGrant(d, 'compte-a', 'passkey', 'session-1'), true)
  // A sheet cancelled is tried again without a new code, within the ten minutes.
  assert.equal(await heldStepUpGrant(d, 'compte-a', 'passkey', 'session-1'), true)
  assert.equal(await heldStepUpGrant(d, 'compte-a', 'passkey', 'session-2'), false)
  assert.equal(await heldStepUpGrant(d, 'compte-b', 'passkey', 'session-1'), false)
  // Nor is it a code: a code of the same purpose is not opened by it.
  assert.equal(await checkStepUp(d, 'compte-a', 'passkey', '000000'), 'expired')
  clock.now = new Date(clock.now.getTime() + STEP_UP_CODE.ttlSeconds * 1000)
  assert.equal(await heldStepUpGrant(d, 'compte-a', 'passkey', 'session-1'), false)
})
