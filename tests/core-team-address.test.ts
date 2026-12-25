// K8c: the team's address, one entry point in the core (teamAddress): the site's settings say it,
// orders and a site's own modules ask there, never order-settings.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EmailField, Payload, PayloadRequest } from 'payload'
import { SiteSettings, teamAddress } from '../src/core/payload/globals/SiteSettings'

const payloadWith = (doc: Record<string, unknown>, asked: unknown[] = []) =>
  ({
    findGlobal: (options: unknown) => {
      asked.push(options)
      return Promise.resolve(doc)
    },
  }) as unknown as Payload

void test('K8c: teamAddress reads the email of the team in the site settings, null when there is none', async () => {
  assert.equal(
    await teamAddress(payloadWith({ teamEmail: 'equipe@site.test' })),
    'equipe@site.test',
  )
  assert.equal(await teamAddress(payloadWith({ teamEmail: '' })), null)
  assert.equal(await teamAddress(payloadWith({})), null)
})

void test('K8c: teamAddress reads in the caller’s transaction, at depth 0', async () => {
  const asked: unknown[] = []
  const req = { context: {} } as unknown as PayloadRequest
  await teamAddress(payloadWith({ teamEmail: 'x@y.test' }, asked), req)
  assert.deepEqual(asked, [{ slug: 'site-settings', depth: 0, req }])
})

void test('K8c: the email of the team is never public, though the site settings are', () => {
  const field = SiteSettings.fields.find(
    (one): one is EmailField => 'name' in one && one.name === 'teamEmail',
  )
  assert.ok(field, 'teamEmail is a field of the site settings')
  const read = field.access?.read
  assert.ok(read, 'its reading is guarded')
  assert.equal(read({ req: { user: null } } as never), false)
})
