// K8: the migration step that makes the live updates a module in a site (scripts/starter/steps).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  MANIFEST,
  registered,
  run,
  unregistered,
} from '../scripts/starter/steps/2026-12-30-realtime-en-module.mjs'

/** A site in memory, as the update gives it to a step. */
function siteOf(files: Record<string, string>) {
  const tree = new Map(Object.entries(files))
  return {
    tree,
    exists: (path: string) => tree.has(path),
    files: () => [...tree.keys()],
    read: (path: string) => tree.get(path) ?? null,
    write: (path: string, text: string) => void tree.set(path, text),
    remove: (path: string) => void tree.delete(path),
    move: (from: string, to: string) => {
      const text = tree.get(from)
      if (text === undefined) return
      tree.set(to, text)
      tree.delete(from)
    },
  }
}

const moved = {
  'src/modules/realtime/channel.ts': 'export const personalChannel = (id: string) => id\n',
  'src/modules/realtime/config.ts': 'export const realtimeConfig = () => null\n',
  'src/modules/realtime/publisher.ts': 'export const centrifugoPublisher = () => null\n',
  'src/modules/realtime/token.ts': 'export const tokenResponse = () => null\n',
  'tests/realtime.test.ts': "import { personalChannel } from '../src/modules/realtime/channel'\n",
  'tests/test_realtime.py': '"""realtime"""\n',
}
const registry = [
  "import type { SiteModule } from '@/core/modules/types'",
  "import { ordersModule } from './orders/module'",
  '',
  'export const modules: readonly SiteModule[] = [',
  '  ordersModule,',
  ']',
  '',
].join('\n')

void test('K8: a site that uses the live updates follows the move, ticks the brick and registers the module', () => {
  const site = siteOf({
    ...moved,
    'site.config.json': JSON.stringify({ deploy: { realtime: true } }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core', 'orders'] }, null, 2),
    'src/modules/index.ts': registry,
    'src/app/api/realtime/token/route.ts':
      "import { tokenResponse } from '@/core/realtime/token'\nexport const GET = tokenResponse\n",
  })
  run(site)
  assert.match(
    site.read('src/app/api/realtime/token/route.ts') ?? '',
    /'@\/modules\/realtime\/token'/,
  )
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['core', 'orders', 'realtime'],
  )
  assert.match(
    site.read('src/modules/index.ts') ?? '',
    /import \{ realtimeModule \} from '\.\/realtime\/module'/,
  )
  assert.match(site.read('src/modules/index.ts') ?? '', / {2}realtimeModule,\n\]/)
  // The manifest written is the step's, which is the starter's own (compared where this repository
  // still has the module: a site that removed it has no such file).
  assert.equal(site.read('src/modules/realtime/module.ts'), MANIFEST)
  if (existsSync('src/modules/realtime/module.ts'))
    assert.equal(MANIFEST, readFileSync('src/modules/realtime/module.ts', 'utf8'))
  // Played again, nothing more.
  const before = new Map(site.tree)
  run(site)
  assert.deepEqual(site.tree, before)
})

void test('K8: a site that does not use them loses the files and their tests, and ticks nothing', () => {
  const site = siteOf({
    ...moved,
    'tests/realtime.test.ts': '// nothing imported\n',
    'site.config.json': JSON.stringify({ deploy: {} }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core'] }, null, 2),
    'src/modules/index.ts': registry,
  })
  run(site)
  for (const path of Object.keys(moved)) assert.equal(site.exists(path), false, path)
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['core'],
  )
  assert.equal(site.read('src/modules/index.ts'), registry)
})

void test('K8: the registry gets the module once', () => {
  const once: string = registered(registry) as string
  assert.equal(registered(once), once)
})

void test('K8: deploy.realtime on but nothing of the site imports it: the files and the registry line go', () => {
  const withLine = registered(registry) as string
  const site = siteOf({
    ...moved,
    'site.config.json': JSON.stringify({ deploy: { realtime: true } }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core'] }, null, 2),
    'src/modules/index.ts': withLine,
    'src/modules/realtime/module.ts': 'export const realtimeModule = {}\n',
  })
  run(site)
  for (const path of [...Object.keys(moved), 'src/modules/realtime/module.ts'])
    assert.equal(site.exists(path), false, path)
  assert.equal(site.read('src/modules/index.ts'), registry)
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['core'],
  )
})

void test('K8: the registry loses the module once, and keeps the rest', () => {
  const once = unregistered(registered(registry) as string) as string
  assert.equal(once, registry)
  assert.equal(unregistered(registry) as string, registry)
})

void test('K8: the step and its own test, which cite the live updates in strings, are not a use by the site', () => {
  // Seen at a site going up (série 22, 26 December 2026): this very test and the step travel with
  // the update tool, their fixtures cite '@/core/realtime/token' in strings, and the module stayed.
  const site = siteOf({
    ...moved,
    'site.config.json': JSON.stringify({ deploy: {} }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core'] }, null, 2),
    'src/modules/index.ts': registry,
    'tests/starter-step-realtime.test.ts': readFileSync(
      'tests/starter-step-realtime.test.ts',
      'utf8',
    ),
    'scripts/starter/steps/2026-12-30-realtime-en-module.mjs': readFileSync(
      'scripts/starter/steps/2026-12-30-realtime-en-module.mjs',
      'utf8',
    ),
  })
  run(site)
  for (const path of Object.keys(moved)) assert.equal(site.exists(path), false, path)
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['core'],
  )
  assert.equal(site.read('src/modules/index.ts'), registry)
})

void test('K8: a real import of the module, even dynamic, is a use', () => {
  const site = siteOf({
    ...moved,
    'site.config.json': JSON.stringify({ deploy: {} }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core'] }, null, 2),
    'src/modules/index.ts': registry,
    'src/modules/chat/notify.ts':
      "// '@/core/realtime/token' cited in a comment\nexport const load = () => import('@/modules/realtime/publisher')\n",
  })
  run(site)
  assert.equal(site.exists('src/modules/realtime/publisher.ts'), true)
  const sibling = siteOf({
    ...moved,
    'site.config.json': JSON.stringify({ deploy: {} }),
    '.starter.json': JSON.stringify({ version: 'x', pieces: ['core'] }, null, 2),
    'src/modules/index.ts': registry,
    'src/modules/chat/live.ts': "export { personalChannel } from '../realtime/server'\n",
  })
  run(sibling)
  assert.equal(sibling.exists('src/modules/realtime/channel.ts'), true)
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['core', 'realtime'],
  )
})
