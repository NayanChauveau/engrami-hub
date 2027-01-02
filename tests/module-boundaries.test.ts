// The module boundaries (architecture review of 8 December 2026, P1): every module of the site,
// the starter's and the site's own, talks to another one only through its public surface.
//
// 1. Between modules, only `api.ts`, `server.ts` and `domain/` of another module.
// 2. No Payload (`payload`, `@payload-config`) loaded by `ui/` or `adapters/http/`.
// 3. A table is read (or written) only by the module that declares it.
// 4. No email sent at once (`smtpTransport(`, `.sendEmail(`, nodemailer), anywhere under src/: it
//    is a notification (`notify`, notifications module), whose email channel is the send queue. The
//    exceptions are named, with their reason, in DIRECT_SENDS (tests/support/architecture.ts).
//    A site names its own for good in `envoisPermis` of its list, each with its reason (an email that
//    carries a token never stored in clear, for example): never a debt, always a reason.
// 5. Always on: nothing reaches that queue but `notify` (queueBypasses).
//
// The rule is on once the site has its architecture-ecarts.json (per site; the starter's own holds
// only its known debts, and `pnpm module:remove` takes out those of a removed module): a site that took the starter before this rule keeps its
// behaviour until it freezes its breaches of the day, once, with
//   node --import tsx tests/module-boundaries.test.ts --ecrire
// From then on, a new breach is refused and a fixed one must leave the list: the same command
// shortens it (it only removes what is gone, never adds). A kind the list does not have yet (`envois`,
// 15 December 2026) is off until the same command freezes it, once, from the site as it is.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveModules } from '../src/core/modules/resolve'
import { modules } from '../src/modules'
import {
  DIRECT_SENDS,
  authLeaks,
  deepImports,
  directSends,
  queueBypasses,
  foreignTables,
  payloadInPresentation,
  ratchet,
  sourceFiles,
} from './support/architecture'

const LIST = 'architecture-ecarts.json'
interface Frozen {
  imports: string[]
  payload: string[]
  tables: string[]
  envois?: string[]
  /** Files that talk to the sign-in library outside its doors (doc 71); only ever shrinks. */
  auth?: string[]
  /** The site's own direct sends, for good: file → reason. Written by hand, kept by --ecrire. */
  envoisPermis?: Record<string, string>
}
type Kind = Exclude<keyof Frozen, 'envoisPermis'>

/** The module that declares each collection (and those its `setup` adds). */
function collectionOwners(): Record<string, string> {
  const resolved = resolveModules(modules)
  const owners: Record<string, string> = {}
  for (const entry of modules) {
    const extra =
      entry.setup?.({ extensionsFor: (target) => resolved.extensions[target] ?? [] }) ?? {}
    for (const collection of [...(entry.collections ?? []), ...(extra.collections ?? [])])
      owners[collection.slug] = entry.name
  }
  return owners
}

const frozen = (): Frozen =>
  existsSync(LIST)
    ? (JSON.parse(readFileSync(LIST, 'utf8')) as Frozen)
    : { imports: [], payload: [], tables: [] }

async function measure(): Promise<Record<Kind, string[]>> {
  const files = await sourceFiles('src/modules')
  return {
    imports: deepImports(files),
    payload: payloadInPresentation(files),
    tables: foreignTables(files, collectionOwners()),
    envois: directSends(await sourceFiles('src'), frozen().envoisPermis),
    auth: authLeaks([
      ...(await sourceFiles('src')),
      ...(existsSync('mobile/src') ? await sourceFiles('mobile/src') : []),
    ]),
  }
}

if (process.argv.includes('--ecrire')) {
  const now = await measure()
  const before: Frozen = existsSync(LIST) ? frozen() : now
  // A kind the list does not have yet starts from the site as it is.
  const kept = (kind: Kind) =>
    (before[kind] ?? now[kind]).filter((entry) => now[kind].includes(entry))
  const next: Frozen = {
    imports: kept('imports'),
    payload: kept('payload'),
    tables: kept('tables'),
    envois: kept('envois'),
    auth: kept('auth'),
    ...(before.envoisPermis ? { envoisPermis: before.envoisPermis } : {}),
  }
  writeFileSync(LIST, JSON.stringify(next, null, 2) + '\n')
  console.log(
    `${LIST} : ${next.imports.length} imports, ${next.payload.length} Payload, ${next.tables.length} tables, ${next.envois?.length ?? 0} envois, ${next.auth?.length ?? 0} auth`,
  )
}

void test('un faux écart de chaque sorte est refusé', () => {
  const files = [
    // Refusé : les entrailles d'un autre module (adaptateur, application, interface).
    { path: 'src/modules/sales/a.ts', source: "import '../artists/adapters/payload/repo'" },
    {
      path: 'src/modules/sales/b.ts',
      source: "import type { X } from '@/modules/money/application/ports'",
    },
    // Refusé aussi pour un module du kit.
    { path: 'src/modules/orders/d.ts', source: "import '../sales/adapters/z'" },
    // Permis : sa surface publique, son propre module, ce qui n'est pas un module.
    {
      path: 'src/modules/sales/c.ts',
      source:
        "import '../artists/server'\nimport '@/modules/money/domain/x'\nimport '../money/api'\nimport './adapters/y'",
    },
    { path: 'src/core/e.ts', source: "import '../modules/orders/composition'" },
    // Les ports d'un module : permis à l'hexagone d'un autre (domain/, application/), pas au reste.
    {
      path: 'src/modules/sales/application/f.ts',
      source: "import type { T } from '../../orders/application/ports'",
    },
    {
      path: 'src/modules/sales/adapters/g.ts',
      source: "import '@/modules/orders/application/ports'",
    },
  ]
  assert.deepEqual(deepImports(files), [
    'src/modules/orders/d.ts → src/modules/sales/adapters/z',
    'src/modules/sales/a.ts → src/modules/artists/adapters/payload/repo',
    'src/modules/sales/adapters/g.ts → src/modules/orders/application/ports',
    'src/modules/sales/b.ts → src/modules/money/application/ports',
  ])
  const payload = [
    { path: 'src/modules/collection/ui/Page.tsx', source: "import { getPayload } from 'payload'" },
    {
      path: 'src/modules/sales/adapters/http/routes.ts',
      source: "import config from '@payload-config'",
    },
    {
      path: 'src/modules/sales/adapters/http/types.ts',
      source: "import type { Payload } from 'payload'\nimport { type Where } from 'payload'",
    },
    {
      path: 'src/modules/sales/adapters/payload/store.ts',
      source: "import { getPayload } from 'payload'",
    },
  ]
  assert.deepEqual(payloadInPresentation(payload), [
    'src/modules/collection/ui/Page.tsx',
    'src/modules/sales/adapters/http/routes.ts',
  ])
  const tables = [
    {
      path: 'src/modules/sales/x.ts',
      source:
        "await payload.find({ collection: 'acquisitions' })\nawait payload.find({ collection: 'sale-links' })\nawait payload.update({ collection: 'artworks' as const, id, data })",
    },
    {
      path: 'src/modules/sales/y.ts',
      source:
        "const FOLLOWS = 'follows'\nconst remove = async (collection: string, where: object) => payload.delete({ collection, where })\nawait remove('certificates', {})\nawait payload.find({ collection: FOLLOWS })",
    },
  ]
  assert.deepEqual(
    foreignTables(tables, {
      acquisitions: 'collection',
      'sale-links': 'sales',
      artworks: 'artworks',
      follows: 'collection',
      certificates: 'certificates',
    }),
    [
      'src/modules/sales/x.ts → acquisitions (collection)',
      'src/modules/sales/x.ts → artworks (artworks)',
      'src/modules/sales/y.ts → certificates (certificates)',
      'src/modules/sales/y.ts → follows (collection)',
    ],
  )
})

void test('un envoi direct est refusé, hors des exceptions nommées', () => {
  const files = [
    { path: 'src/modules/sales/a.ts', source: 'const t = smtpTransport(settings.smtp)' },
    { path: 'src/modules/sales/b.ts', source: 'await req.payload.sendEmail({ to })' },
    { path: 'src/modules/sales/f.ts', source: 'await sendEmailNow(email, { payload })' },
    { path: 'src/core/c.ts', source: "import nodemailer from 'nodemailer'" },
    // Permis : la file, et ce qui porte seulement le mot.
    { path: 'src/modules/sales/d.ts', source: 'await notify({ payload }, to, event, data)' },
    { path: 'src/modules/sales/e.ts', source: 'await sendSpaceEmail(kind, to, email)' },
    { path: 'src/modules/accounts/adapters/email/account-emails.ts', source: 'smtpTransport(x)' },
    {
      path: 'src/modules/notifications/adapters/email/smtp-sender.ts',
      source: 'smtpTransport(x)',
    },
  ]
  assert.deepEqual(directSends(files), [
    'src/core/c.ts',
    'src/modules/sales/a.ts',
    'src/modules/sales/b.ts',
    'src/modules/sales/f.ts',
  ])
  // Les exceptions voulues : les identifiants (jamais gardés), le transport et la sortie de la file.
  assert.ok(Object.values(DIRECT_SENDS).every((reason) => reason.length > 0))
})

void test('une exception du site a sa raison, et sort de la liste quand elle n’envoie plus en direct', async () => {
  const files = [{ path: 'src/modules/sales/lien.ts', source: 'smtpTransport(x)' }]
  assert.deepEqual(directSends(files), ['src/modules/sales/lien.ts'])
  assert.deepEqual(directSends(files, { 'src/modules/sales/lien.ts': 'jeton jamais gardé' }), [])
  const permitted = frozen().envoisPermis ?? {}
  const sending = directSends(await sourceFiles('src'))
  for (const [path, reason] of Object.entries(permitted)) {
    assert.ok(reason.trim().length > 0, `${path} : une exception dit sa raison`)
    assert.ok(sending.includes(path), `${path} n’envoie plus en direct : à retirer de envoisPermis`)
  }
})

void test('la file email ne s’atteint que par notify', async () => {
  assert.deepEqual(
    queueBypasses([
      { path: 'src/modules/sales/a.ts', source: "payload.find({ collection: 'email-sends' })" },
      {
        path: 'src/modules/sales/b.ts',
        source: "import { enqueue } from '@/modules/notifications/application/deliver'",
      },
      {
        path: 'src/modules/sales/c.ts',
        source: "import { notify } from '@/modules/notifications/server'",
      },
      {
        path: 'src/modules/notifications/server.ts',
        source: "import './adapters/payload/collection'",
      },
    ]),
    ['src/modules/sales/a.ts', 'src/modules/sales/b.ts'],
  )
  // Règle fixe, sur tout le site : personne aujourd'hui.
  assert.deepEqual(queueBypasses(await sourceFiles('src')), [])
})

void test('seules les portes du module des comptes parlent à la bibliothèque de connexion', () => {
  const files = [
    // Refusé : la bibliothèque elle-même, ou son instance, hors du module des comptes.
    {
      path: 'src/modules/payouts/adapters/better-auth/codes.ts',
      source: "import type { Auth } from 'better-auth'",
    },
    {
      path: 'src/modules/sales/a.ts',
      source: 'const session = await getAuth().api.getSession({ headers })',
    },
    { path: 'src/core/b.ts', source: "import { expo } from '@better-auth/expo'" },
    { path: 'mobile/src/app/index.tsx', source: "import { authClient } from '@/core/auth'" },
    {
      path: 'mobile/src/site/c.ts',
      source: "import { createAuthClient } from 'better-auth/react'",
    },
    // Permis : le module des comptes, le socle de l'app, et les portes.
    {
      path: 'src/modules/accounts/adapters/better-auth/auth.ts',
      source: "import { betterAuth } from 'better-auth'",
    },
    { path: 'src/modules/accounts/server.ts', source: 'getAuth()' },
    { path: 'mobile/src/core/http.ts', source: 'await authClient.getCookie()' },
    {
      path: 'src/modules/sales/d.ts',
      source: "import { accountById, stepUp } from '@/modules/accounts/server'",
    },
    { path: 'mobile/src/app/e.tsx', source: "import { useAccount } from '@/core/auth'" },
  ]
  assert.deepEqual(authLeaks(files), [
    'mobile/src/app/index.tsx',
    'mobile/src/site/c.ts',
    'src/core/b.ts',
    'src/modules/payouts/adapters/better-auth/codes.ts',
    'src/modules/sales/a.ts',
  ])
})

void test('le cliquet refuse un écart nouveau et réclame la sortie d’un écart corrigé', () => {
  assert.deepEqual(ratchet(['a', 'b', 'c'], ['a', 'b']), { added: ['c'], gone: [] })
  assert.deepEqual(ratchet(['a'], ['a', 'b']), { added: [], gone: ['b'] })
})

const off = existsSync(LIST)
  ? false
  : `pas de ${LIST} : règle à activer (node --import tsx tests/module-boundaries.test.ts --ecrire)`

const offFor = (kind: Kind) =>
  frozen()[kind] === undefined &&
  `${kind} absent de ${LIST} : règle à activer (node --import tsx tests/module-boundaries.test.ts --ecrire)`

for (const [kind, rule] of [
  ['envois', 'envoie un email tout de suite (passer par notify du module notifications)'],
  ['imports', 'importe les entrailles d’un autre module (permis : server.ts, domain/, api.ts)'],
  ['payload', 'ouvre Payload dans ui/ ou adapters/http/ (passer par le server.ts du module)'],
  ['tables', 'lit la table d’un autre module (passer par son server.ts)'],
  [
    'auth',
    'parle à la bibliothèque de connexion (passer par accounts/server.ts ou mobile/src/core/auth.ts)',
  ],
] as const)
  void test(`aucun écart nouveau : ${kind}`, { skip: off || offFor(kind) }, async () => {
    const { added, gone } = ratchet((await measure())[kind], frozen()[kind] ?? [])
    assert.deepEqual(added, [], `Écart nouveau, ${rule} :\n${added.join('\n')}`)
    assert.deepEqual(
      gone,
      [],
      `Corrigé, à retirer de ${LIST} (node --import tsx tests/module-boundaries.test.ts --ecrire) :\n${gone.join('\n')}`,
    )
  })
