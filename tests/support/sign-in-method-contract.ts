// The contract every way to sign in passes (connexion pour 5 ans, doc 71, série K2; CPT-097): a new
// way is added to SIGN_IN_METHOD_IDS and METHOD_PIECES, and these checks run for it without a test
// written by hand. They read the options Better Auth is built with: a closed way brings no plugin
// and no provider (so no route), an open one brings exactly its own; every way is named in both
// languages; the code by email cannot be closed.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import {
  getAuthOptions,
  placeholderSenders,
} from '../../src/modules/accounts/adapters/better-auth/auth'
import { METHOD_PIECES } from '../../src/modules/accounts/adapters/better-auth/methods'
import {
  ALWAYS_OPEN,
  SIGN_IN_METHOD_IDS,
  SIGN_IN_METHOD_LABELS,
  openMethods,
  type SignInMethodId,
} from '../../src/modules/accounts/application/sign-in-methods'

/** Credentials for every provider, so that a way is closed only by the list, never by a missing key. */
export function everyCredential(): Record<string, string> {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return {
    GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secret',
    APPLE_CLIENT_ID: 'com.example.site',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  }
}

/** The plugins and providers of the options built with these open ways. */
export function piecesOf(methods: readonly string[], env: Record<string, string>) {
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  const options = getAuthOptions(placeholderSenders, 'https://site.test', { env, methods })
  return {
    plugins: new Set<string>(options.plugins.map((plugin) => plugin.id)),
    providers: new Set(Object.keys(options.socialProviders)),
  }
}

/** Every check of the contract, for one way. */
export function checkSignInMethod(method: SignInMethodId, env: Record<string, string>): void {
  const pieces = METHOD_PIECES[method]
  assert.ok(pieces, `${method} : ses pièces sont décrites (adapters/better-auth/methods.ts)`)
  // 1. Named in both languages (« Mon compte », CPT-075, CPT-103).
  for (const locale of ['fr', 'en'] as const)
    assert.ok(SIGN_IN_METHOD_LABELS[method][locale].trim(), `${method} : nommé en ${locale}`)
  // 2. Open: its own plugins and providers are there.
  const open = piecesOf(
    openMethods([method], () => true),
    env,
  )
  for (const plugin of pieces.plugins)
    assert.ok(open.plugins.has(plugin), `${method} ouvert : ${plugin}`)
  for (const provider of pieces.providers)
    assert.ok(open.providers.has(provider), `${method} ouvert : ${provider}`)
  if (method === ALWAYS_OPEN) return
  // 3. Closed: none of them (no route answers, CPT-097), and the code stays.
  const closed = piecesOf(
    openMethods(
      SIGN_IN_METHOD_IDS.filter((other) => other !== method),
      () => true,
    ),
    env,
  )
  for (const plugin of pieces.plugins)
    assert.ok(!closed.plugins.has(plugin), `${method} fermé : ${plugin}`)
  for (const provider of pieces.providers)
    assert.ok(!closed.providers.has(provider), `${method} fermé : ${provider}`)
  for (const plugin of METHOD_PIECES[ALWAYS_OPEN]?.plugins ?? [])
    assert.ok(closed.plugins.has(plugin), `${method} fermé : le code reste`)
}
