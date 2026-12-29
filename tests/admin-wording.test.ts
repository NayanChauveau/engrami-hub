import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { fr } from '@payloadcms/translations/languages/fr'
import type { FieldAccess, PayloadRequest } from 'payload'
import { adminTranslations } from '../src/core/admin/translations'
import { ADMIN_GRAPHICS, ADMIN_ICON } from '../src/core/admin/graphics'
import { INVITATION } from '../src/core/admin/invitations'
import { Users } from '../src/core/payload/collections/Users'
import { site } from '../src/core/site'
import { builtConfig } from './support/admin-menu'

void test('the French wording overrides only keys Payload has, and none reads like a machine', () => {
  const stock = fr.translations as unknown as Record<string, Record<string, string>>
  for (const [section, keys] of Object.entries(adminTranslations.fr))
    for (const [key, value] of Object.entries(keys)) {
      assert.equal(typeof stock[section]?.[key], 'string', `${section}.${key}`)
      assert.doesNotMatch(value, /nouveau ou nouvelle|\(e\)|Payload|Bloc bascule|avec succès/, key)
    }
  assert.equal(adminTranslations.fr.general.createNew, 'Ajouter')
})

void test('the administration carries the site’s name and icon, not Payload’s', async () => {
  const config = await builtConfig([])
  assert.equal(config.admin.meta.titleSuffix, ` - ${site.identity.displayName}`)
  assert.deepEqual(config.admin.components.graphics, ADMIN_GRAPHICS)
  // Merged with the plugins' own keys (payload-totp, lexical), which stay.
  const translations = config.i18n.translations as Record<string, Record<string, object>>
  const general = translations['fr']?.['general'] as Record<string, string>
  for (const [key, value] of Object.entries(adminTranslations.fr.general))
    assert.equal(general[key], value, key)
  assert.ok(translations['fr']?.['totpPlugin'])
  const graphics = await import('../src/core/admin/components/SiteGraphics')
  for (const path of Object.values(ADMIN_GRAPHICS)) {
    const name = path.split('#')[1] ?? ''
    assert.equal(typeof graphics[name as keyof typeof graphics], 'function', path)
  }
  assert.ok(existsSync(`public${ADMIN_ICON}`))
})

const admin = { id: 1, role: 'admin', collection: 'users' }
const request = (user: unknown, context: Record<string, unknown> = {}) =>
  ({ user, context }) as unknown as PayloadRequest

void test('an administrator is added only through an invitation', () => {
  const create = Users.access?.create
  assert.ok(create)
  assert.equal(create({ req: request(admin) }), false)
  assert.equal(create({ req: request(admin, { [INVITATION]: true }) }), true)
  assert.equal(create({ req: request(null, { [INVITATION]: true }) }), false)
})

void test('one cannot unlock, or change the role of, one’s own account', () => {
  const unlock = Users.access?.unlock
  assert.ok(unlock)
  assert.equal(unlock({ req: request(admin), id: 1 }), false)
  assert.equal(unlock({ req: request(admin), id: '1' as never }), false)
  assert.equal(unlock({ req: request(admin), id: 2 }), true)
  // The unlock operation itself (no document id): any administrator.
  assert.equal(unlock({ req: request(admin) }), true)
  assert.equal(unlock({ req: request(null), id: 2 }), false)
  const role = Users.fields.find((field) => 'name' in field && field.name === 'role')
  const update = (role as { access?: { update?: FieldAccess } }).access?.update
  assert.ok(update)
  assert.equal(update({ req: request(admin), id: 1 } as never), false)
  assert.equal(update({ req: request(admin), id: 2 } as never), true)
  assert.equal(update({ req: request(admin) } as never), true)
  assert.equal(update({ req: request(admin), doc: { id: 1 } } as never), false)
  assert.equal(update({ req: request(admin), data: { id: 1 } } as never), false)
  assert.equal(update({ req: request(admin), doc: { id: 2 } } as never), true)
})

void test('a collection’s description shows above its list only; the lone « Éditer » tab goes', async () => {
  const { LIST_DESCRIPTION } = await import('../src/core/payload/admin-groups')
  const config = await builtConfig([
    {
      name: 'probe',
      dependsOn: [],
      collections: [
        { slug: 'described', admin: { description: 'La liste.' }, fields: [] },
        {
          slug: 'own-description',
          admin: { description: 'x', components: { Description: '/x#X' } },
          fields: [],
        },
        { slug: 'versioned', versions: { maxPerDoc: 5 }, fields: [] },
      ],
      globals: [{ slug: 'settings-probe', admin: { description: 'Réglages.' }, fields: [] }],
    },
  ])
  const collection = (slug: string) => config.collections.find((entry) => entry.slug === slug)
  assert.equal(collection('described')?.admin.components?.Description, LIST_DESCRIPTION)
  assert.equal(collection('own-description')?.admin.components?.Description, '/x#X')
  const global = config.globals.find((entry) => ['settings-probe'].includes(entry.slug))
  assert.ok(global)
  // A global is one page: its description stays above it.
  const components = global.admin.components as { elements?: { Description?: unknown } }
  assert.equal(components.elements?.Description, undefined)
  const tabShown = (entity: unknown) => {
    const views = (entity as { admin: { components?: { views?: { edit?: object } } } }).admin
      .components?.views?.edit as { default?: { tab?: { condition?: () => boolean } } } | undefined
    return views?.default?.tab?.condition?.() ?? true
  }
  assert.equal(tabShown(collection('described')), false)
  assert.equal(tabShown(global), false)
  assert.equal(tabShown(collection('versioned')), true)
})

void test('content languages are named in French, and a notice says when it is not the main one', async () => {
  const { languageName } = await import('../src/core/payload/config')
  assert.equal(languageName('en'), 'Anglais')
  assert.equal(languageName('fr'), 'Français')
  const config = await builtConfig([])
  const localization = config.localization
  assert.ok(localization)
  for (const locale of localization.locales)
    assert.equal(locale.label, languageName(locale.code), locale.code)
  assert.deepEqual(config.admin.components.header, [
    '/core/admin/components/ContentLocaleNotice#ContentLocaleNotice',
  ])
})

void test('date fields of forms read in French, day-only ones without the time', async () => {
  const { DATE_DISPLAY, DAY_DISPLAY, withFrenchDates } =
    await import('../src/core/payload/admin-groups')
  const entity = withFrenchDates({
    slug: 'probe',
    fields: [
      { name: 'at', type: 'date' },
      { name: 'day', type: 'date', admin: { date: { pickerAppearance: 'dayOnly' } } },
      { name: 'own', type: 'date', admin: { date: { displayFormat: 'd MMMM yyyy' } } },
      { type: 'group', name: 'inner', fields: [{ name: 'nested', type: 'date' }] },
      { type: 'tabs', tabs: [{ label: 'A', fields: [{ name: 'tabbed', type: 'date' }] }] },
      { name: 'text', type: 'text' },
    ],
  })
  const format = (field: unknown) =>
    (field as { admin?: { date?: { displayFormat?: string } } }).admin?.date?.displayFormat
  const [at, day, own, inner, tabs, text] = entity.fields as {
    fields?: unknown[]
    tabs?: { fields: unknown[] }[]
  }[]
  assert.equal(format(at), DATE_DISPLAY)
  assert.equal(format(day), DAY_DISPLAY)
  assert.equal(format(own), 'd MMMM yyyy')
  assert.equal(format(inner?.fields?.[0]), DATE_DISPLAY)
  assert.equal(format(tabs?.tabs?.[0]?.fields[0]), DATE_DISPLAY)
  assert.equal(format(text), undefined)
})

void test('the administration has no Open Graph image: /api/og answers 400 without drawing it', async () => {
  // Payload drew it with the site's icon, which its image library cannot read there: a relative URL
  // (« Image source must be an absolute URL: /site-icon.svg ») and no import map in an API route,
  // so each link preview of an admin page logged an error and answered 502. The administration is
  // private: with 'off', Payload's route answers 400 without drawing nor logging, and its pages
  // carry no og:image (@payloadcms/next, routes/rest/og and utilities/meta).
  const config = await builtConfig([])
  assert.equal(config.admin.meta.defaultOGImageType, 'off')
})
