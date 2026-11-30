import assert from 'node:assert/strict'
import { test } from 'node:test'
import { versionLabel, versionLabels } from '../src/modules/decks/ui/format'

void test('versionLabel: a CI version reads as its date, a numbered one keeps its number', () => {
  assert.equal(versionLabel('fr', '2026-11-30T09:12:33Z+abc1234'), '30 nov. 2026')
  assert.equal(versionLabel('en', '2026-11-30T09:12:33Z+abc1234'), '30 Nov 2026')
  assert.equal(versionLabel('fr', '2026-11-30T09:12:33Z+abc1234', true), '30 nov. 2026, 10:12')
  assert.equal(versionLabel('fr', '2026-11-24T00:00:00Z+v0.1.3'), '24 nov. 2026 · v0.1.3')
  assert.equal(versionLabel('fr', '2026-02-05'), '5 févr. 2026')
  // Anything else is shown as it is: versions are opaque.
  for (const opaque of ['v0.1.15', 'local', '2026-13-45T00:00:00Z', ''])
    assert.equal(versionLabel('fr', opaque), opaque)
})

void test('versionLabels: the time appears only where two versions share a day', () => {
  assert.deepEqual(
    versionLabels('fr', [
      '2026-12-02T08:00:00Z+ccc1234',
      '2026-11-30T14:05:00Z+bbb1234',
      '2026-11-30T09:12:00Z+aaa1234',
    ]),
    ['2 déc. 2026', '30 nov. 2026, 15:05', '30 nov. 2026, 10:12'],
  )
})
