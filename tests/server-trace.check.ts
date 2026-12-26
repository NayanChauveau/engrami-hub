// The files the production build traces for the server's instrumentation (src/instrumentation.ts)
// carry no build tooling. Next.js builds that trace apart from the routes': withPayload's
// outputFileTracingExcludes never reach it. When the instrumentation loaded Payload's configuration
// to start the job queues, the trace pulled @payloadcms/db-postgres → drizzle-kit/api → esbuild,
// esbuild-register and TypeScript into the web image, which the containers' smoke test refuses
// (deploy/smoke.py, ABSENT_FROM_WEB). Run on the build of the web group (tests/run.mjs,
// NEXT_DIST_DIR), apart from the unit tests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

/** Build tooling the web server never loads: migrations run in the ops image. */
const TOOLING =
  /node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(esbuild|esbuild-register|@esbuild\/[^/]+|drizzle-kit|typescript)\//

void test('the instrumentation’s trace carries neither esbuild, drizzle-kit nor TypeScript', () => {
  const dist = process.env['NEXT_DIST_DIR'] ?? '.next'
  const trace = JSON.parse(
    readFileSync(join(dist, 'server', 'instrumentation.js.nft.json'), 'utf8'),
  ) as { files: string[] }
  assert.ok(trace.files.length > 0, 'a trace with files')
  const tooling = trace.files.filter((file) => TOOLING.test(file))
  const packages = [...new Set(tooling.map((file) => TOOLING.exec(file)?.[2] ?? file))].sort()
  assert.deepEqual(
    packages,
    [],
    `${String(tooling.length)} fichiers d’outils de build dans la trace de l’instrumentation (${packages.join(', ')}), par exemple ${tooling.slice(0, 2).join(', ')}`,
  )
})

void test('the tooling pattern sees each package in pnpm’s layout, never a lookalike', () => {
  for (const file of [
    '../../node_modules/.pnpm/drizzle-kit@0.31.4/node_modules/drizzle-kit/api.js',
    '../../node_modules/.pnpm/esbuild@0.25.0/node_modules/esbuild/lib/main.js',
    '../../node_modules/.pnpm/esbuild-register@3.6.0_esbuild@0.25.0/node_modules/esbuild-register/dist/node.js',
    '../../node_modules/.pnpm/@esbuild+darwin-arm64@0.28.2/node_modules/@esbuild/darwin-arm64/bin/esbuild',
    '../../node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/lib/typescript.js',
  ])
    assert.match(file, TOOLING, file)
  for (const file of [
    '../../node_modules/.pnpm/drizzle-orm@0.44.0/node_modules/drizzle-orm/index.js',
    '../../node_modules/.pnpm/pino@9.0.0/node_modules/pino/pino.js',
  ])
    assert.doesNotMatch(file, TOOLING, file)
})
