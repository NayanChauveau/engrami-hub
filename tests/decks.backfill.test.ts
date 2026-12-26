import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tagSlug, validateAuthorTags } from '../src/modules/decks/domain/tags'
import {
  BACKFILL_TAGS,
  planBackfill,
  tagLabel,
} from '../src/migrations/20261228_000200_catalogue_backfill'

void test('the five decks get their reviewed tags, each list valid and within the author cap', () => {
  assert.deepEqual(BACKFILL_TAGS, {
    'french-geography': ['geography', 'france', 'maps'],
    'art-history': ['art-history', 'painting', 'art'],
    nature: ['nature', 'biology', 'plants', 'animals'],
    'wset3-wine': ['wine', 'wset', 'certification'],
    'diving-theory': ['diving', 'scuba', 'ffessm', 'french'],
  })
  for (const slugs of Object.values(BACKFILL_TAGS)) {
    assert.equal(validateAuthorTags(slugs).ok, true)
    for (const slug of slugs) assert.deepEqual(tagSlug(slug), { ok: true, value: slug })
  }
})

void test('labels read well and keep the names of bodies in capitals', () => {
  assert.equal(tagLabel('art-history'), 'Art history')
  assert.equal(tagLabel('wset'), 'WSET')
  assert.equal(tagLabel('ffessm'), 'FFESSM')
  assert.equal(tagLabel('maps'), 'Maps')
})

void test('only the decks that exist are planned; the others are skipped', () => {
  assert.deepEqual(planBackfill([]), [])
  const steps = planBackfill([
    { id: 7, deckId: 'nature', hasAuthorTags: false },
    { id: 8, deckId: 'someone-elses', hasAuthorTags: false },
  ])
  assert.deepEqual(
    steps.map((step) => [step.deck, step.tags.map((tag) => tag.slug)]),
    [[7, ['nature', 'biology', 'plants', 'animals']]],
  )
})

void test('a deck that already has author tags is left alone, so a second run plans nothing', () => {
  const tagged = Object.keys(BACKFILL_TAGS).map((deckId, id) => ({
    id,
    deckId,
    hasAuthorTags: true,
  }))
  assert.deepEqual(planBackfill(tagged), [])
})
