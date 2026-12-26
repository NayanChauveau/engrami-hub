import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SanitizedConfig } from 'payload'
import { builtConfig, siteConfig } from './support/admin-menu'

const no = () => false
const lockOf = (config: SanitizedConfig, slug: string) =>
  config.collections.find((collection) => collection.slug === slug)?.lockDocuments

void test('a collection hidden from the administration, or written by code alone, takes no lock', async () => {
  const config = await builtConfig([
    {
      name: 'probe',
      dependsOn: [],
      collections: [
        { slug: 'edited', fields: [] },
        { slug: 'read-only-list', access: { create: no, update: no }, fields: [] },
        { slug: 'hidden', admin: { hidden: true }, fields: [] },
        { slug: 'hidden-for-admins', admin: { hidden: () => true }, fields: [] },
        { slug: 'updated-only', access: { create: no }, fields: [] },
        { slug: 'created-only', access: { update: no }, fields: [] },
        // Asks Payload itself (a where clause, a promise): the administration may write.
        {
          slug: 'where',
          access: { create: no, update: () => ({ id: { equals: 1 } }) },
          fields: [],
        },
        { slug: 'async', access: { create: no, update: () => Promise.resolve(false) }, fields: [] },
        // The site's own choice always wins.
        { slug: 'forced', admin: { hidden: true }, lockDocuments: { duration: 60 }, fields: [] },
        { slug: 'off', lockDocuments: false, fields: [] },
      ],
    },
  ])
  assert.equal(lockOf(config, 'read-only-list'), false)
  assert.equal(lockOf(config, 'hidden'), false)
  assert.equal(lockOf(config, 'hidden-for-admins'), false)
  assert.equal(lockOf(config, 'off'), false)
  for (const slug of ['edited', 'updated-only', 'created-only', 'where', 'async', 'users', 'media'])
    assert.notEqual(lockOf(config, slug), false, slug)
  assert.deepEqual(lockOf(config, 'forced'), { duration: 60 })
  const lockable = lockableCollections(config)
  assert.ok(lockable.includes('edited') && !lockable.includes('hidden'))
})

/**
 * The collections Payload's lock query names one by one (payload-locked-documents: one relation per
 * lockable collection, plus the accounts that hold the locks).
 */
function lockableCollections(config: SanitizedConfig): string[] {
  const locks = config.collections.find(({ slug }) => slug === 'payload-locked-documents')
  const related = (name: string) => {
    const field = locks?.fields.find((candidate) => 'name' in candidate && candidate.name === name)
    const to = field && 'relationTo' in field ? field.relationTo : []
    return typeof to === 'string' ? [to] : to
  }
  return [...new Set([...related('document'), ...related('user')])]
}

/** PostgreSQL refuses a function call of more than 100 arguments; the margin is for the next ones. */
const MOST_LOCKABLE = 90

/** Why the lock query would fail with these lockable collections; null when it holds. */
function lockProblem(lockable: readonly string[]): string | null {
  if (lockable.length <= MOST_LOCKABLE) return null
  return (
    `${String(lockable.length)} collections verrouillables, pour ${String(MOST_LOCKABLE)} au plus. ` +
    'La requête des documents verrouillés de Payload nomme une colonne par collection, et ' +
    'PostgreSQL la refuse au-delà de 100 : l’administration ne s’ouvrirait plus. Une collection ' +
    'cachée de l’administration, ou que seul le code écrit (create et update qui renvoient false), ' +
    'n’a pas de verrou par défaut. Pour les autres, `lockDocuments: false` sur celles que deux ' +
    `administrateurs n’éditent jamais en même temps. Verrouillables : ${lockable.join(', ')}.`
  )
}

void test(`more than ${String(MOST_LOCKABLE)} lockable collections are refused, saying which and why`, async () => {
  const many = Array.from({ length: 95 }, (_, index) => ({
    slug: `edited-${String(index)}`,
    fields: [],
  }))
  const hidden = Array.from({ length: 20 }, (_, index) => ({
    slug: `hidden-${String(index)}`,
    admin: { hidden: true },
    fields: [],
  }))
  const crowded = lockableCollections(
    await builtConfig([{ name: 'probe', dependsOn: [], collections: [...many, ...hidden] }]),
  )
  const problem = lockProblem(crowded)
  assert.ok(problem, `${String(crowded.length)} lockable`)
  assert.match(problem, /^97 collections verrouillables, pour 90 au plus/)
  assert.match(problem, /lockDocuments: false/)
  assert.match(problem, /edited-94/)
  assert.doesNotMatch(problem, /hidden-/)
  // The hidden ones alone stay well under.
  const calm = lockableCollections(
    await builtConfig([
      { name: 'probe', dependsOn: [], collections: [...many.slice(0, 80), ...hidden] },
    ]),
  )
  assert.equal(lockProblem(calm), null)
})

void test(`the site has at most ${String(MOST_LOCKABLE)} lockable collections`, async () => {
  const problem = lockProblem(lockableCollections(await siteConfig()))
  assert.equal(problem, null, problem ?? '')
})
