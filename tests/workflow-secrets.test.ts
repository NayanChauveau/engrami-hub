// The deploy workflows name the site's secrets one by one (scripts/starter/workflow-secrets.mjs):
// never the whole `secrets` context, and never a production-only secret outside production.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import {
  WORKFLOW_STAGES,
  outOfSync,
  productionOnly,
  renderBlock,
  withSiteSecrets,
} from '../scripts/starter/workflow-secrets.mjs'

const temporary: string[] = []
after(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

const site = JSON.parse(readFileSync('site.config.json', 'utf8')) as Parameters<
  typeof renderBlock
>[0]
const read = (path: string) => readFileSync(path, 'utf8')
const withLiveSecret = {
  deploy: {
    requiredSecrets: ['POSTGRES_PASSWORD', 'PAYLOAD_SECRET'],
    optionalSecrets: [
      'STRIPE_TEST_CONNECT_WEBHOOK_SECRET',
      'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET',
      'PUSH_TOKEN',
    ],
  },
}

void test('the deploy workflows name the site’s secrets as site.config.json lists them', () => {
  assert.deepEqual(outOfSync(read, site), [], 'node scripts/workflow-secrets.mjs --ecrire')
})

void test('no workflow hands a job the whole secrets context', () => {
  for (const path of Object.keys(WORKFLOW_STAGES))
    assert.doesNotMatch(read(path), /toJSON\(\s*secrets\s*\)/, path)
})

void test('production names every secret; a stage never reads a *_LIVE_* one', () => {
  const production = renderBlock(withLiveSecret, 'production')
  const preprod = renderBlock(withLiveSecret, 'preprod')
  for (const name of [
    ...withLiveSecret.deploy.requiredSecrets,
    ...withLiveSecret.deploy.optionalSecrets,
  ])
    assert.match(
      production,
      new RegExp(`^ {6}${name}: \\$\\{\\{ secrets\\.${name} \\}\\}$`, 'm'),
      name,
    )
  assert.match(preprod, /^ {6}STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: '' # production seule$/m)
  assert.doesNotMatch(preprod, /secrets\.[A-Z0-9_]*LIVE/)
  assert.match(
    preprod,
    /^ {6}STRIPE_TEST_CONNECT_WEBHOOK_SECRET: \$\{\{ secrets\.STRIPE_TEST_CONNECT_WEBHOOK_SECRET \}\}$/m,
  )
})

void test('productionOnlySecrets keeps a secret out of a stage; without it, nothing else changes', () => {
  const config = { deploy: { ...withLiveSecret.deploy, productionOnlySecrets: ['PUSH_TOKEN'] } }
  assert.match(renderBlock(config, 'preprod'), /^ {6}PUSH_TOKEN: '' # production seule$/m)
  assert.match(renderBlock(config, 'production'), /PUSH_TOKEN: \$\{\{ secrets\.PUSH_TOKEN \}\}/)
  // The default (no productionOnlySecrets): only the *_LIVE_* names are production-only.
  assert.equal(productionOnly('PUSH_TOKEN', withLiveSecret), false)
  assert.equal(productionOnly('STRIPE_LIVE_SECRET_KEY', withLiveSecret), true)
  assert.equal(productionOnly('LIVE_KEY', withLiveSecret), true)
  assert.equal(productionOnly('DELIVERY_KEY', withLiveSecret), false)
})

void test('deploy.realtime adds its two secrets to both stages; off, the block is unchanged', () => {
  const on = { deploy: { ...withLiveSecret.deploy, realtime: true } }
  for (const stage of ['production', 'preprod']) {
    const block = renderBlock(on, stage)
    for (const name of ['REALTIME_API_KEY', 'REALTIME_TOKEN_PRIVATE_KEY'])
      assert.match(block, new RegExp(`^ {6}${name}: \\$\\{\\{ secrets\\.${name} \\}\\}$`, 'm'))
    // Derived by deploy/dispatch.py from the private key: never a secret of the repository.
    assert.doesNotMatch(block, /REALTIME_TOKEN_PUBLIC_KEY/)
    assert.equal(
      renderBlock({ deploy: { ...withLiveSecret.deploy, realtime: false } }, stage),
      renderBlock(withLiveSecret, stage),
    )
  }
})

void test('the block is rewritten in place, other files and blockless workflows untouched', () => {
  const text = read('.github/workflows/deploy-preprod.yml')
  const rewritten = withSiteSecrets('.github/workflows/deploy-preprod.yml', text, withLiveSecret)
  assert.notEqual(rewritten, text)
  assert.equal(rewritten.split(renderBlock(withLiveSecret, 'preprod')).length, 2)
  // Everything outside the block is the kit's.
  const outside = (value: string) =>
    value.replace(/# Secrets du site[\s\S]*# Fin des secrets du site\./, '')
  assert.equal(outside(rewritten), outside(text))
  assert.equal(withSiteSecrets('docker-compose.prod.yml', text, withLiveSecret), text)
  assert.equal(
    withSiteSecrets('.github/workflows/deploy.yml', 'env: {}\n', withLiveSecret),
    'env: {}\n',
  )
  assert.deepEqual(
    outOfSync((path) => (path.endsWith('deploy.yml') ? 'env: {}\n' : null), site),
    ['.github/workflows/deploy.yml'],
  )
})

void test('the command refuses a workflow out of step, then rewrites it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-secrets-'))
  temporary.push(dir)
  cpSync('.github/workflows', join(dir, '.github/workflows'), { recursive: true })
  writeFileSync(join(dir, 'site.config.json'), JSON.stringify(withLiveSecret))
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('scripts/workflow-secrets.mjs'), ...args], {
      cwd: dir,
      encoding: 'utf8',
    })
  const refused = run()
  assert.equal(refused.status, 1, refused.stderr)
  assert.match(refused.stderr, /deploy-preprod\.yml/)
  assert.match(refused.stderr, /--ecrire/)
  assert.equal(run('--ecrire').status, 0)
  assert.equal(run().status, 0)
  assert.match(
    readFileSync(join(dir, '.github/workflows/deploy.yml'), 'utf8'),
    /STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: \$\{\{ secrets/,
  )
  assert.match(
    readFileSync(join(dir, '.github/workflows/deploy-preprod.yml'), 'utf8'),
    /STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: '' # production seule/,
  )
})
