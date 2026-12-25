// next dev's filesystem cache (Turbopack, on by default in Next 16) in the test suite: never read
// again, since each run builds in a folder of its own, it wrote for 32 s and compacted for 33 s in
// the middle of the browser journeys at 4 CPU, and a page compiled beforehand answered in 36 s
// (first real Linux rehearsal, parcours-argent.spec.ts:502, 15 December 2026). NEXT_DEV_FILE_CACHE=off
// turns it off (tests/run.mjs sets it for its servers); without it, nothing changes.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const devCache = (value: string | undefined) => {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env['NEXT_DEV_FILE_CACHE']
  if (value !== undefined) env['NEXT_DEV_FILE_CACHE'] = value
  const read = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "const { default: config } = await import('./next.config.mjs'); console.log(JSON.stringify(config.experimental?.turbopackFileSystemCacheForDev ?? null))",
    ],
    { encoding: 'utf8', env },
  )
  assert.equal(read.status, 0, read.stderr)
  return JSON.parse(read.stdout.trim().split('\n').at(-1) ?? 'null') as boolean | null
}

void test('next dev keeps its filesystem cache by default, and the suite turns it off', () => {
  assert.equal(devCache(undefined), true)
  assert.equal(devCache('off'), false)
})

void test('the suite’s servers run with next dev’s filesystem cache off', async () => {
  const { readFile } = await import('node:fs/promises')
  assert.match(await readFile('tests/run.mjs', 'utf8'), /NEXT_DEV_FILE_CACHE: 'off'/)
})
