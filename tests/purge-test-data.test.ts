import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Payload } from 'payload'
import { purgeTestData, STARTER_PURGED } from '../src/core/payload/purge-test-data'

/** A Payload that records the deletions, with these collections and this maintenance switch. */
function fakePayload(
  slugs: readonly string[],
  { maintenance = true, failing = '' }: { maintenance?: boolean; failing?: string } = {},
) {
  const deleted: string[] = []
  const payload = {
    config: { admin: { user: 'users' }, collections: slugs.map((slug) => ({ slug })) },
    findGlobal: () => Promise.resolve({ maintenance }),
    delete: ({ collection }: { collection: string }) => {
      deleted.push(collection)
      return Promise.resolve({
        docs: [{ id: 1 }],
        errors: collection === failing ? [{ id: 1, message: 'refus' }] : [],
      })
    },
  }
  return { payload: payload as unknown as Payload, deleted }
}

const silent = () => undefined

void test('the purge is refused while the site is open, before any deletion', async () => {
  const { payload, deleted } = fakePayload([...STARTER_PURGED], { maintenance: false })
  await assert.rejects(purgeTestData(payload, [], silent), /maintenance/)
  assert.deepEqual(deleted, [])
})

void test('the starter purges its own collections, skipping those of a removed module', async () => {
  const { payload, deleted } = fakePayload(['orders', 'email-outbox', 'pages'])
  await purgeTestData(payload, [], silent)
  assert.deepEqual(deleted, ['email-outbox', 'orders'])
})

void test('the site collections go first, in the order the site gives', async () => {
  const { payload, deleted } = fakePayload([...STARTER_PURGED, 'certificates', 'artists'])
  const lines: string[] = []
  await purgeTestData(payload, ['certificates', 'artists'], (line) => lines.push(line))
  assert.deepEqual(deleted, ['certificates', 'artists', ...STARTER_PURGED])
  assert.ok(lines.some((line) => line.startsWith('certificates : 1')))
})

void test('a site collection that does not exist stops the purge before any deletion', async () => {
  // A misspelt name would otherwise be skipped silently and leave its test data behind.
  const { payload, deleted } = fakePayload([...STARTER_PURGED, 'artists'])
  await assert.rejects(purgeTestData(payload, ['artists', 'artwork'], silent), /artwork/)
  assert.deepEqual(deleted, [])
})

void test('the administrators and Payload’s own collections are never purged', async () => {
  for (const slug of ['users', 'payload-jobs']) {
    const { payload, deleted } = fakePayload([...STARTER_PURGED, slug])
    await assert.rejects(purgeTestData(payload, [slug], silent), new RegExp(slug))
    assert.deepEqual(deleted, [])
  }
})

void test('a site collection named twice, or also purged by the starter, is refused', async () => {
  const { payload } = fakePayload([...STARTER_PURGED, 'artists'])
  await assert.rejects(purgeTestData(payload, ['artists', 'artists'], silent), /artists/)
  await assert.rejects(purgeTestData(payload, ['orders'], silent), /orders/)
})

void test('a failed deletion stops the purge', async () => {
  const { payload, deleted } = fakePayload([...STARTER_PURGED, 'artists'], { failing: 'artists' })
  await assert.rejects(purgeTestData(payload, ['artists'], silent), /artists/)
  assert.deepEqual(deleted, ['artists'])
})

void test('the CI script purges the collections of the site slot', () => {
  const script = readFileSync('src/scripts/purge-test-data-ci.ts', 'utf8')
  assert.match(script, /import \{ siteCollections \} from '@slot\/purge'/)
  assert.match(script, /purgeTestData\(payload, siteCollections/)
})
