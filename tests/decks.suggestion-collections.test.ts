import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CollectionConfig, PayloadRequest } from 'payload'
import { CardSuggestions } from '../src/modules/decks/adapters/payload/CardSuggestions'
import { DeckGithubLinks } from '../src/modules/decks/adapters/payload/DeckGithubLinks'
import { GithubLinkStates } from '../src/modules/decks/adapters/payload/GithubLinkStates'
import { SuggestionBlocks } from '../src/modules/decks/adapters/payload/SuggestionBlocks'

// The access rules of the collections the « Suggest a fix » feature stores its rows in: the
// administrators read them, nobody writes them through Payload's API (the use cases do, with the
// Local API), and the secrets are never readable, not even by an administrator.

const admin = { user: { collection: 'users', role: 'admin' } } as unknown as PayloadRequest
const learner = { user: { collection: 'customers', id: 3 } } as unknown as PayloadRequest
const nobody = { user: null } as unknown as PayloadRequest

const decide = async (rule: unknown, req: PayloadRequest): Promise<unknown> => {
  assert.equal(typeof rule, 'function')
  return (rule as (args: { req: PayloadRequest }) => unknown)({ req })
}

const collections: [CollectionConfig, { delete: boolean }][] = [
  [CardSuggestions, { delete: true }],
  [DeckGithubLinks, { delete: true }],
  [SuggestionBlocks, { delete: true }],
  [GithubLinkStates, { delete: false }],
]

for (const [collection, rules] of collections) {
  void test(`${collection.slug}: administrators read, nobody creates or updates through the API`, async () => {
    const { access } = collection
    assert.equal(await decide(access?.read, admin), true)
    assert.equal(await decide(access?.read, learner), false)
    assert.equal(await decide(access?.read, nobody), false)
    for (const req of [admin, learner, nobody]) {
      assert.equal(await decide(access?.create, req), false)
      assert.equal(await decide(access?.update, req), false)
    }
    assert.equal(await decide(access?.delete, admin), rules.delete)
    assert.equal(await decide(access?.delete, learner), false)
  })
}

void test('the report token, the link state and its repositories are never readable', async () => {
  const unreadable = (collection: CollectionConfig, name: string) => {
    const field = collection.fields.find(
      (candidate) => 'name' in candidate && candidate.name === name,
    )
    assert.ok(field && 'access' in field && field.access, `${collection.slug}.${name}`)
    return Promise.all([admin, learner, nobody].map((req) => decide(field.access?.read, req)))
  }
  for (const [collection, name] of [
    [CardSuggestions, 'reportTokenHash'],
    [GithubLinkStates, 'tokenHash'],
    [GithubLinkStates, 'repositories'],
  ] as const)
    assert.deepEqual(await unreadable(collection, name), [false, false, false])
})
