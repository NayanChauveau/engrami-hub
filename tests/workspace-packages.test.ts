import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { isPerSite, parseManifest, pieceOf } from '../scripts/starter/manifest.mjs'
import { workspaceChecks } from '../scripts/workspace-checks.mjs'
import { isAllowed } from '../scripts/site-values.mjs'

// A site may add a mobile app (mobile/) and shared packages (packages/*) as pnpm workspaces.
const manifest = parseManifest(await readFile('starter.json', 'utf8'))
const temporary: string[] = []
after(async () => {
  for (const dir of temporary) await rm(dir, { recursive: true, force: true })
})

void test('pnpm workspaces: the site, mobile/ and packages/*', async () => {
  const workspace = await readFile('pnpm-workspace.yaml', 'utf8')
  for (const entry of ["- '.'", "- 'mobile'", "- 'packages/*'"])
    assert.ok(workspace.includes(entry), entry)
  // `pnpm add <package>` at the root keeps working (the site is the root package).
  assert.match(workspace, /^ignoreWorkspaceRootCheck: true$/m)
  // Jest (tests of mobile/) pulls a file watcher whose prebuilt binary is enough: no build script.
  assert.match(workspace, /^  '@parcel\/watcher': false$/m)
})

void test('mobile/ and packages/ belong to the site, never to the starter, but for the contract', () => {
  assert.ok(isPerSite(manifest, 'mobile/app/index.tsx'))
  assert.ok(isPerSite(manifest, 'packages/shared/src/index.ts'))
  // The contract between the site and its clients is the kit's (core).
  assert.ok(!isPerSite(manifest, 'packages/contract/src/index.ts'))
  assert.equal(pieceOf(manifest, 'packages/contract/src/index.ts'), 'core')
  // Like src/site: the app and the shared packages may name the site (title, scheme, package).
  assert.ok(isAllowed('mobile/app.json'))
  assert.ok(isAllowed('packages/shared/package.json'))
})

void test('the site type-check and lint leave mobile/ and packages/ to their own tools', async () => {
  const tsconfig = JSON.parse(await readFile('tsconfig.json', 'utf8')) as { exclude?: string[] }
  for (const dir of ['mobile', 'packages']) assert.ok(tsconfig.exclude?.includes(dir), dir)
  const eslint = await readFile('eslint.config.mjs', 'utf8')
  for (const glob of [
    'mobile/**',
    "'packages/*'",
    "'!packages/contract/'",
    "'!packages/errors/'",
    "'!packages/i18n/'",
  ])
    assert.ok(eslint.includes(glob), glob)
})

void test('workspaces with a check script are found, the others are not', async () => {
  // A site that added its own workspaces has them here: only the starter's own files are fixed.
  for (const found of await workspaceChecks('.'))
    assert.match(found.dir, /^(mobile|packages\/[^/]+)$/)
  const root = await mkdtemp(join(tmpdir(), 'workspace-checks-'))
  temporary.push(root)
  const write = async (dir: string, scripts: Record<string, string>) => {
    await mkdir(join(root, dir), { recursive: true })
    await writeFile(join(root, dir, 'package.json'), JSON.stringify({ name: dir, scripts }))
  }
  await write('mobile', { check: 'tsc --noEmit' })
  await write('packages/shared', { check: 'tsc --noEmit' })
  await write('packages/empty', { build: 'tsc' })
  assert.deepEqual(await workspaceChecks(root), [
    { name: 'mobile', dir: 'mobile' },
    { name: 'packages/shared', dir: 'packages/shared' },
  ])
})
