import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adminMenu } from '@slot/admin-menu'
import { closedGroupsOf, withClosedGroups } from '../src/core/admin/nav-groups'
import { assertMenu, builtConfig, menuEntries, menuOrder, siteConfig } from './support/admin-menu'

void test('the core entries sit in their menu group, API tab hidden, groups in order', async () => {
  // Declared in reverse on purpose: the build must sort them.
  const config = await builtConfig([
    {
      name: 'probe',
      dependsOn: [],
      collections: [
        { slug: 'tech', admin: { group: 'Technique' }, fields: [] },
        { slug: 'shop', admin: { group: 'Boutique' }, fields: [] },
        { slug: 'first', admin: { group: 'Commandes' }, fields: [] },
      ],
    },
  ])
  const group = (slug: string) =>
    [...config.collections, ...config.globals].find((e) => e.slug === slug)?.admin.group
  assert.equal(group('users'), 'Comptes')
  assert.equal(group('media'), 'Site')
  assert.equal(group('site-settings'), 'Site')
  assert.equal(group('legal-pages'), 'Site')
  assertMenu(config)
  assert.deepEqual(menuOrder(config), ['Commandes', 'Boutique', 'Site', 'Comptes', 'Technique'])
})

void test('the public images list shows a thumbnail and no translation column', async () => {
  const config = await builtConfig([])
  const media = config.collections.find((c) => c.slug === 'media')
  assert.ok(media)
  assert.equal(typeof media.upload === 'object' && media.upload.adminThumbnail, 'thumbnail')
  assert.ok(media.admin.defaultColumns?.includes('filename'))
  assert.ok(!media.admin.defaultColumns?.includes('translationStatus'))
})

void test('the site menu: every visible entry in a group of the site, groups in its order', async () => {
  // The whole configuration of this site (its modules, its globals, its menu), not only the
  // starter's: on 3 December 2026 an entry without a group sat in Payload's « Collections » above
  // everything, and the site's own groups below « Technique », with no test to see it.
  assertMenu(await siteConfig(), adminMenu)
})

void test('a site menu orders the groups, and places and names the starter entries', async () => {
  const config = await builtConfig(
    [
      {
        name: 'probe',
        dependsOn: [],
        collections: [
          { slug: 'tech', admin: { group: 'Technique' }, fields: [] },
          { slug: 'second', admin: { group: 'Ventes' }, fields: [] },
          { slug: 'first', admin: { group: 'Ventes' }, fields: [] },
        ],
      },
    ],
    {
      groups: ['Ventes', 'Site', 'Comptes', 'Technique'],
      closed: ['Technique'],
      entries: {
        first: {},
        users: { group: 'Technique', label: 'Personnes', singular: 'Personne' },
        'site-settings': { label: 'Mise en ligne', description: 'Ouvrir le site.' },
        media: { defaultColumns: ['filename'] },
      },
    },
  )
  assert.deepEqual(menuOrder(config), ['Ventes', 'Site', 'Technique'])
  assert.deepEqual(menuEntries(config)['Ventes'], ['Firsts', 'Seconds'])
  // Listed entries first, in the menu's order; the others after, as declared.
  assert.deepEqual(menuEntries(config)['Technique']?.slice(0, 2), ['Personnes', 'Teches'])
  const users = config.collections.find((c) => c.slug === 'users')
  assert.deepEqual(users?.labels, { singular: 'Personne', plural: 'Personnes' })
  const settings = config.globals.find((g) => g.slug === 'site-settings')
  assert.equal(settings?.label, 'Mise en ligne')
  assert.equal(settings.admin.description, 'Ouvrir le site.')
  const media = config.collections.find((c) => c.slug === 'media')
  assert.deepEqual(media?.admin.defaultColumns, ['filename'])
  assert.deepEqual(closedGroupsOf(config), ['Technique'])
})

void test('the closed groups are written closed once, and the administrator choice then stays', () => {
  assert.deepEqual(withClosedGroups(null, ['Technique']), {
    groups: { Technique: { open: false } },
  })
  assert.deepEqual(
    withClosedGroups({ groups: { Site: { open: false } }, open: true }, ['Technique']),
    { groups: { Site: { open: false }, Technique: { open: false } }, open: true },
  )
  // Opened by the administrator: nothing to write.
  assert.equal(withClosedGroups({ groups: { Technique: { open: true } } }, ['Technique']), null)
  assert.equal(withClosedGroups(null, []), null)
})
