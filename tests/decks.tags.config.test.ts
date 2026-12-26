import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CollectionConfig, PayloadRequest, SelectField } from 'payload'
import { DeckTagBlocks } from '../src/modules/decks/adapters/payload/DeckTagBlocks'
import { DeckTags } from '../src/modules/decks/adapters/payload/DeckTags'
import { TagProposals } from '../src/modules/decks/adapters/payload/TagProposals'
import { Tags } from '../src/modules/decks/adapters/payload/Tags'
import { decksModule } from '../src/modules/decks/module'

const as = (user: unknown) => ({ req: { user } as PayloadRequest })
const admin = { collection: 'users', role: 'admin' }

const uniques = (collection: CollectionConfig) =>
  (collection.indexes ?? []).filter((index) => index.unique).map((index) => index.fields)
const cascades = (table: string) =>
  (decksModule.schema ?? [])
    .filter((complement) => complement.table === table)
    .flatMap((complement) => complement.onDelete ?? [])
    .filter((one) => one.action === 'cascade')
    .map((one) => one.column)

void test('the four collections are registered in the decks module', () => {
  assert.deepEqual(
    [Tags, DeckTags, TagProposals, DeckTagBlocks].map((collection) => collection.slug),
    ['tags', 'deck-tags', 'tag-proposals', 'deck-tag-blocks'],
  )
  const slugs = (decksModule.collections ?? []).map((collection) => collection.slug)
  for (const slug of ['tags', 'deck-tags', 'tag-proposals', 'deck-tag-blocks'])
    assert.ok(slugs.includes(slug), slug)
  assert.ok(decksModule.migrations?.includes('20261228_000000_tags'))
})

void test('tags: a unique slug, a label, a merge target and a ban date', () => {
  const names = Tags.fields.map((field) => ('name' in field ? field.name : ''))
  for (const name of ['slug', 'label', 'mergedInto', 'bannedAt']) assert.ok(names.includes(name))
  const slug = Tags.fields.find((field) => 'name' in field && field.name === 'slug')
  assert.equal(slug && 'unique' in slug ? slug.unique : false, true)
  const merged = Tags.fields.find((field) => 'name' in field && field.name === 'mergedInto')
  assert.ok(merged && merged.type === 'relationship' && merged.relationTo === 'tags')
  assert.notEqual(merged.required, true)
})

void test('the unique indexes: one tag per deck, one proposal per customer, one block per tag', () => {
  assert.deepEqual(uniques(DeckTags), [['deck', 'tag']])
  assert.deepEqual(uniques(TagProposals), [['deck', 'tag', 'customer']])
  assert.deepEqual(uniques(DeckTagBlocks), [['deck', 'tag']])
})

void test('deck-tags: the source is author or community', () => {
  const source = DeckTags.fields.find(
    (field): field is SelectField => field.type === 'select' && field.name === 'source',
  )
  assert.ok(source)
  assert.deepEqual(
    source.options.map((option) => (typeof option === 'string' ? option : option.value)),
    ['author', 'community'],
  )
})

void test('deleting a deck deletes its tags, proposals and blocks; deleting an account its proposals', () => {
  assert.deepEqual(cascades('deck_tags'), ['deck_id', 'tag_id'])
  assert.deepEqual(cascades('tag_proposals'), ['deck_id', 'tag_id', 'customer_id'])
  assert.deepEqual(cascades('deck_tag_blocks'), ['deck_id', 'tag_id'])
})

void test('access: deck-tags are public to read; writes only by the use cases', async () => {
  assert.equal(await DeckTags.access?.read?.(as(null)), true)
  for (const collection of [TagProposals, DeckTagBlocks]) {
    assert.equal(await collection.access?.read?.(as(null)), false, collection.slug)
    assert.equal(await collection.access?.read?.(as({ collection: 'customers' })), false)
  }
  for (const collection of [TagProposals, DeckTagBlocks])
    for (const operation of ['create', 'update', 'delete'] as const)
      assert.equal(
        await collection.access?.[operation]?.(as(admin) as never),
        false,
        `${collection.slug} ${operation}`,
      )
  for (const operation of ['create', 'update'] as const)
    assert.equal(await DeckTags.access?.[operation]?.(as(admin) as never), false, operation)
  for (const operation of ['create', 'update'] as const) {
    assert.equal(await Tags.access?.[operation]?.(as(admin) as never), true, operation)
    assert.equal(await Tags.access?.[operation]?.(as(null) as never), false, operation)
    assert.equal(await Tags.access?.[operation]?.(as({ collection: 'customers' }) as never), false)
  }
})

void test('access: a tag is never deleted, not even by an administrator (ban or merge it)', async () => {
  for (const user of [admin, null, { collection: 'customers' }])
    assert.equal(await Tags.access?.delete?.(as(user) as never), false, JSON.stringify(user))
})

void test('access: only administrators read the tags collection (banned and unshown words stay private)', async () => {
  assert.equal(await Tags.access?.read?.(as(admin) as never), true)
  for (const user of [null, { collection: 'customers' }, { collection: 'users', role: 'editor' }])
    assert.equal(await Tags.access?.read?.(as(user) as never), false, JSON.stringify(user))
})

void test('deck-tags: an administrator removes one tag from one deck; nobody else does', async () => {
  assert.equal(await DeckTags.access?.delete?.(as(admin) as never), true)
  for (const user of [null, { collection: 'customers' }, { collection: 'users', role: 'editor' }])
    assert.equal(await DeckTags.access?.delete?.(as(user) as never), false, JSON.stringify(user))
  // The removal goes through the tags use cases (the waiting tags, the catalogue row).
  assert.equal(DeckTags.hooks?.afterDelete?.length, 1)
})
