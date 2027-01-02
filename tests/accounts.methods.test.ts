// The ways to sign in, the one door that opens accounts, and the relay of Apple (connexion pour
// 5 ans, doc 71, série K2): CPT-097 (each way an option of the site, closed by default, the code
// always open), MOD-020 (a closed account's provider identity joins nothing, even behind a new
// address), CPT-106 (the relay codes counted by the relay account, a relay account that holds
// something never erased).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APIError } from 'better-auth/api'
import { accountHooks, ACCOUNT_REFUSED } from '../src/modules/accounts/adapters/better-auth/auth'
import {
  RELAY_NOT_EMPTY,
  guardRelay,
  guardRelayEmpty,
} from '../src/modules/accounts/adapters/better-auth/apple-relay'
import {
  heldByModules,
  identityRefusedByModules,
} from '../src/modules/accounts/application/account-creation'
import {
  SIGN_IN_METHOD_IDS,
  openMethods,
} from '../src/modules/accounts/application/sign-in-methods'
import { checkSignInMethod, everyCredential, piecesOf } from './support/sign-in-method-contract'

const env = everyCredential()

for (const method of SIGN_IN_METHOD_IDS)
  void test(`CPT-097 : le contrat des moyens de connexion, ${method}`, () => {
    checkSignInMethod(method, env)
  })

void test('CPT-097 : sans liste, le site garde ses moyens d’avant, chacun derrière ses identifiants', () => {
  assert.deepEqual(
    openMethods(undefined, () => true),
    ['email-code', 'email-link', 'google', 'apple'],
  )
  assert.deepEqual(
    openMethods(undefined, (method) => method !== 'apple'),
    ['email-code', 'email-link', 'google'],
  )
  // Les options seules (sans liste, scripts et différence des migrations) gardent tout.
  const all = piecesOf(['email-code', 'email-link', 'google', 'apple'], env)
  assert.ok(
    all.plugins.has('magic-link') && all.providers.has('google') && all.providers.has('apple'),
  )
})

void test('CPT-097 : la liste du site donne l’ordre, et le code par email est toujours ouvert', () => {
  assert.deepEqual(
    openMethods(['google', 'apple', 'email-code'], () => true),
    ['google', 'apple', 'email-code'],
  )
  assert.deepEqual(
    openMethods(['google'], () => true),
    ['email-code', 'google'],
  )
  assert.deepEqual(
    openMethods(['google', 'google'], () => false),
    ['email-code'],
  )
  // Un site qui ferme le lien : Google, Apple, le code ; le lien fermé n'a plus de route.
  const sansLien = piecesOf(
    openMethods(['google', 'apple', 'email-code'], () => true),
    env,
  )
  assert.equal(sansLien.plugins.has('magic-link'), false)
  assert.ok(sansLien.plugins.has('email-otp'))
})

void test('MOD-020 : l’identité d’un fournisseur gardée en empreinte n’ouvre rien, même derrière une adresse neuve', async () => {
  const asked: string[] = []
  const hooks = accountHooks({
    refusesIdentity: async (provider, subject) => {
      asked.push(`${provider}:${subject}`)
      return provider === 'apple' && subject === 'sub-ferme'
    },
  })
  await assert.rejects(
    hooks.account.create.before({ providerId: 'apple', accountId: 'sub-ferme', accessToken: 'x' }),
    (error: unknown) => error instanceof APIError && error.body?.code === ACCOUNT_REFUSED,
  )
  const kept = await hooks.account.create.before({
    providerId: 'google',
    accountId: 'sub-libre',
    accessToken: 'x',
  })
  // Les jetons restent effacés (CPT-074).
  assert.equal(kept.data.accessToken, null)
  // Le code par email (credential) n'a pas d'identité chez un fournisseur : rien n'est demandé.
  await hooks.account.create.before({ providerId: 'credential', accountId: 'u1' })
  assert.deepEqual(asked, ['apple:sub-ferme', 'google:sub-libre'])
})

void test('MOD-020 : un module qui refuse l’identité suffit ; sans module, tout passe', async () => {
  const refusing = { refusesIdentity: async (provider: string) => provider === 'google' }
  assert.equal(await identityRefusedByModules([{}, refusing], 'google', 's'), true)
  assert.equal(await identityRefusedByModules([{}, refusing], 'apple', 's'), false)
  assert.equal(await identityRefusedByModules([], 'google', 's'), false)
})

void test('CPT-106 : les codes du relais Apple sont comptés par le compte relais', async () => {
  const seen: string[] = []
  const allows = async (kind: 'send' | 'verify', relay: string, request?: Request) => {
    seen.push(`${kind}:${relay}:${request ? 'requête' : 'sans requête'}`)
    return relay !== 'relais-epuise'
  }
  await guardRelay({ allows }, 'send', 'relais-1')
  await assert.rejects(
    guardRelay({ allows }, 'verify', 'relais-epuise', new Request('https://site.test')),
    (error: unknown) => error instanceof APIError && error.statusCode === 429,
  )
  // Même sans la requête du visiteur (M6), le compteur du compte relais tourne.
  assert.deepEqual(seen, ['send:relais-1:sans requête', 'verify:relais-epuise:requête'])
  await guardRelay({}, 'send', 'relais-1')
})

void test('CPT-106 : un compte relais qui garde quelque chose n’est jamais effacé', async () => {
  await assert.rejects(
    guardRelayEmpty({ holds: async () => true }, 'relais-1'),
    (error: unknown) => error instanceof APIError && error.body?.code === RELAY_NOT_EMPTY,
  )
  await guardRelayEmpty({ holds: async () => false }, 'relais-1')
  await guardRelayEmpty({}, 'relais-1')
  assert.equal(await heldByModules([{ holds: async () => true }], 'relais-1'), true)
  assert.equal(await heldByModules([{}], 'relais-1'), false)
})
