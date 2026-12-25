// tests/support/suite-env.mjs: the suite never inherits a real credential, whether it comes from
// the shell or from an env file of the folder that Next or Payload would load in its stages
// (10 December 2026: a folder whose .env had STRIPE_TEST_CONNECT_WEBHOOK_SECRET made a test that
// expects "no webhook secret" fail with a signature error).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { envFileKeys, isCredential, withoutCredentials } from './support/suite-env.mjs'

const folder = (files: Record<string, string>) => {
  const directory = mkdtempSync(join(tmpdir(), 'suite-env-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text)
  return directory
}

void test('a webhook secret written only in the .env of the folder is emptied for the suite', () => {
  const directory = folder({
    '.env': 'STRIPE_TEST_CONNECT_WEBHOOK_SECRET=whsec_connect\nSITE_NAME=Demo\n',
  })
  try {
    const env = withoutCredentials({ PATH: '/bin' }, directory)
    assert.equal(env['STRIPE_TEST_CONNECT_WEBHOOK_SECRET'], '')
    assert.equal(env['PATH'], '/bin')
    assert.equal('SITE_NAME' in env, false, 'an ordinary setting of the .env stays as it is')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('any webhook secret, whatever its provider, and the provider keys of the shell', () => {
  const directory = folder({
    '.env.local': 'export OTHER_PROVIDER_WEBHOOK_SECRET="x"\n# SMTP_URL=commented\n',
    '.env.test': 'GOOGLE_MAPS_API_KEY=k\n',
    '.env.example': 'EXAMPLE_WEBHOOK_SECRET=not-loaded\n',
  })
  try {
    const env = withoutCredentials({ STRIPE_TEST_SECRET_KEY: 'sk_test', HOME: '/h' }, directory)
    assert.equal(env['OTHER_PROVIDER_WEBHOOK_SECRET'], '')
    assert.equal(env['GOOGLE_MAPS_API_KEY'], '')
    assert.equal(env['STRIPE_TEST_SECRET_KEY'], '')
    assert.equal(env['HOME'], '/h')
    assert.equal('SMTP_URL' in env, false, 'a commented line is not a key')
    assert.equal('EXAMPLE_WEBHOOK_SECRET' in env, false, '.env.example is never loaded')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('the credential rule', () => {
  for (const key of ['STRIPE_LIVE_WEBHOOK_SECRET', 'ACME_WEBHOOK_SECRET', 'SMTP_URL', 'EMAIL_FROM'])
    assert.equal(isCredential(key), true, key)
  for (const key of ['PATH', 'DATABASE_URL', 'WEBHOOK_SECRET_HINT', 'SITE_NAME'])
    assert.equal(isCredential(key), false, key)
})

void test('a folder without env file gives no key', () => {
  const directory = folder({})
  try {
    assert.deepEqual(envFileKeys(directory), [])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('tests/run.mjs builds its environment with this rule', async () => {
  const { readFileSync } = await import('node:fs')
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(runner, /withoutCredentials\(process\.env, '\.'\)/)
})
