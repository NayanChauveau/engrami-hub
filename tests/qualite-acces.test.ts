// The routes and collections with their access control (scripts/qualite/acces.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { changes, controlOf, urlOf } from '../scripts/qualite/acces.mjs'

const script = join(import.meta.dirname, '../scripts/qualite/acces.mjs')

void test('a route file’s URL, groups left out', () => {
  assert.equal(urlOf('src/app/(frontend)/api/artworks/[id]/route.ts'), '/api/artworks/[id]')
  assert.equal(urlOf('src/app/(payload)/api/[...slug]/route.ts'), '/api/[...slug]')
})

void test('the control a handler reaches, by kind', () => {
  assert.equal(controlOf(new Set(['json', 'getSession'])), 'session')
  assert.equal(controlOf(new Set(['constructEvent'])), 'signature')
  assert.equal(controlOf(new Set(['timingSafeEqual'])), 'secret')
  assert.equal(controlOf(new Set(['json'])), null)
})

void test('what is new or changed since the previous inventory', () => {
  const before = [
    { route: 'GET /a', controle: 'session', fichier: 'x' },
    { route: 'GET /b', controle: 'session', fichier: 'x' },
  ]
  const now = [
    { route: 'GET /a', controle: 'session', fichier: 'moved' },
    { route: 'GET /b', controle: 'déclarée', fichier: 'x' },
    { route: 'POST /c', controle: 'session', fichier: 'x' },
  ]
  assert.deepEqual(
    changes(now, before).map((entry) => [entry.route, entry.changement]),
    [
      ['GET /b', 'modifiée'],
      ['POST /c', 'nouvelle'],
    ],
  )
})

void test('proof: a route without a guard fails, then passes once declared; the maintenance is not a guard', () => {
  const site = mkdtempSync(join(tmpdir(), 'acces-preuve-'))
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(site, path)), { recursive: true })
    writeFileSync(join(site, path), text)
  }
  write('package.json', '{}')
  // The typescript the script loads from the site: this repository's.
  mkdirSync(join(site, 'node_modules'), { recursive: true })
  spawnSync('ln', [
    '-s',
    join(import.meta.dirname, '../node_modules/typescript'),
    join(site, 'node_modules/typescript'),
  ])
  write(
    'src/core/session.ts',
    'export async function readSession(r: Request) { return r }\nexport async function maintenanceState() { return readSession(new Request("x")) }\n',
  )
  write(
    'src/modules/m/http.ts',
    "import { readSession, maintenanceState } from '@/core/session'\n" +
      'async function forAccount(r: Request, h: () => Response) { await readSession(r); return h() }\n' +
      'export function mine(r: Request) { return forAccount(r, () => new Response()) }\n' +
      'export async function open(r: Request) { await maintenanceState(); return new Response() }\n',
  )
  write('src/app/(frontend)/api/mine/route.ts', "export { mine as GET } from '@/modules/m/http'\n")
  write('src/app/(frontend)/api/open/route.ts', "export { open as POST } from '@/modules/m/http'\n")
  write(
    'src/modules/m/collection.ts',
    "import type { CollectionConfig } from 'payload'\nexport const C: CollectionConfig = { slug: 'things', access: { read: () => true, update: adminOnly }, fields: [] }\n",
  )
  const run = () =>
    spawnSync('node', [script, '--racine', site, '--json', join(site, 'acces.json')], {
      encoding: 'utf8',
    })
  const refused = run()
  assert.equal(refused.status, 1, refused.stdout)
  assert.match(refused.stderr, /POST \/api\/open .*aucun contrôle/)
  assert.doesNotMatch(refused.stderr, /GET \/api\/mine/)
  write(
    'acces-routes.json',
    JSON.stringify({ declarees: { 'POST /api/open': 'formulaire ouvert, limite de débit' } }),
  )
  const accepted = run()
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.match(
    accepted.stdout,
    /2 routes \(1 par session, 0 par signature, 0 par secret, 1 déclarées/,
  )
  write(
    'acces-routes.json',
    JSON.stringify({ declarees: { 'POST /api/open': 'x', 'GET /gone': 'y' } }),
  )
  assert.match(run().stderr, /GET \/gone n'existe plus/)
})

void test('every route of the kit itself has a control the inventory sees, or says what controls it', () => {
  // The probe of the routes read as a stream (envois/sonde-du-kit) came in without a word here, and
  // a site's inventory failed on it (27 December 2026): the kit's own routes are checked here first.
  const out = join(mkdtempSync(join(tmpdir(), 'acces-kit-')), 'acces.json')
  const result = spawnSync(
    'node',
    [script, '--racine', join(import.meta.dirname, '..'), '--json', out],
    {
      encoding: 'utf8',
    },
  )
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
})
