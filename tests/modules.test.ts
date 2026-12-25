import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveModules } from '../src/core/modules/resolve'
import {
  comparedBySchemaChecks,
  missingReadModels,
  payloadTableName,
  readModelTablesFilter,
  withoutReadModelSequences,
} from '../src/core/modules/read-models'
import type { SiteModule } from '../src/core/modules/types'

const a: SiteModule = { name: 'a', dependsOn: [] }
const b: SiteModule = { name: 'b', dependsOn: ['a'], extensions: { a: { x: 1 } } }

void test('modules resolve in dependency order with their extensions', () => {
  const resolved = resolveModules([b, a])
  assert.deepEqual(resolved.names, ['a', 'b'])
  assert.deepEqual(resolved.extensions['a'], [{ x: 1 }])
  assert.deepEqual(resolved.dependencies, { a: [], b: ['a'] })
})

void test('a broken registry is refused', () => {
  assert.throws(() => resolveModules([a, a]), /a/)
  assert.throws(() => resolveModules([b]), /a/)
  assert.throws(() => resolveModules([a, { name: 'c', dependsOn: [], extensions: { a: 1 } }]), /c/)
  assert.throws(
    () =>
      resolveModules([
        { name: 'x', dependsOn: ['y'] },
        { name: 'y', dependsOn: ['x'] },
      ]),
    /cycle/i,
  )
  const collection = { slug: 'orders', fields: [] }
  assert.throws(
    () =>
      resolveModules([
        { name: 'p', dependsOn: [], collections: [collection] },
        { name: 'q', dependsOn: [], collections: [collection] },
      ]),
    /orders/,
  )
})

void test('setup receives the extensions addressed to its module', () => {
  let seen: readonly unknown[] = []
  resolveModules([
    {
      ...a,
      setup: (context) => {
        seen = context.extensionsFor('a')
        return {}
      },
    },
    b,
  ])
  assert.deepEqual(seen, [{ x: 1 }])
})

void test('collections, globals, tasks and queues are gathered in module order', () => {
  const resolved = resolveModules([
    { name: 'p', dependsOn: [], collections: [{ slug: 'one', fields: [] }], queues: ['jobs'] },
    {
      name: 'q',
      dependsOn: ['p'],
      globals: [{ slug: 'two', fields: [] }],
      queues: ['jobs', 'other'],
      setup: () => ({ collections: [{ slug: 'three', fields: [] }] }),
    },
  ])
  assert.deepEqual(
    resolved.collections.map((c) => c.slug),
    ['one', 'three'],
  )
  assert.deepEqual(
    resolved.globals.map((g) => g.slug),
    ['two'],
  )
  assert.deepEqual(resolved.queues, ['jobs', 'other'])
})

void test('dashboard panels of the modules reach the built Payload config, in module order', async () => {
  const keys = ['PAYLOAD_SECRET', 'DATABASE_URL', 'APP_URL'] as const
  const saved = keys.map((key) => process.env[key])
  Object.assign(process.env, {
    PAYLOAD_SECRET: 'x'.repeat(32),
    DATABASE_URL: 'postgres://user:pass@localhost:5432/none',
    APP_URL: 'http://localhost:3000',
  })
  try {
    const { buildSiteConfig } = await import('../src/core/payload/config')
    const panel = '/modules/a/admin/Panel#Panel'
    const other = '/modules/b/admin/Other#Other'
    const config = await buildSiteConfig({
      modules: [
        { ...b, dashboard: [other] },
        { ...a, dashboard: [panel] },
      ],
      baseDir: process.cwd() + '/src',
    })
    const paths = config.admin.components.beforeDashboard.map((entry) =>
      typeof entry === 'string' ? entry : (entry as { path: string }).path,
    )
    assert.deepEqual(paths, [panel, other])
    const bare = await buildSiteConfig({ modules: [a], baseDir: process.cwd() + '/src' })
    assert.deepEqual(bare.admin.components.beforeDashboard, [])
  } finally {
    keys.forEach((key, index) => {
      const value = saved[index]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    })
  }
})

void test('a module extends a part of the core without depending on it; no module takes its name', () => {
  const check = { openingRefusal: () => null }
  const resolved = resolveModules([
    a,
    { name: 'c', dependsOn: ['a'], extensions: { a: 1, 'site-settings': check } },
  ])
  assert.deepEqual(resolved.extensions['site-settings'], [check])
  assert.throws(() => resolveModules([{ name: 'site-settings', dependsOn: [] }]), /site-settings/)
})

void test('read models: gathered in module order, each table once, never a Payload table', () => {
  const search = {
    name: 'search',
    dependsOn: [],
    collections: [{ slug: 'catalogue-items', fields: [] }],
    readModels: { tables: ['catalogue_entries'], extensions: ['pg_trgm'] },
  }
  const resolved = resolveModules([
    search,
    {
      name: 'other',
      dependsOn: [],
      readModels: { tables: ['other_rows'], extensions: ['pg_trgm'] },
    },
  ])
  assert.deepEqual(resolved.readModels, {
    tables: ['catalogue_entries', 'other_rows'],
    extensions: ['pg_trgm'],
  })
  const refused = (readModels: { tables: string[]; extensions?: string[] }, pattern: RegExp) => {
    assert.throws(() => resolveModules([{ ...search, readModels }]), pattern)
  }
  refused({ tables: [] }, /sans table/)
  refused({ tables: ['Catalogue'] }, /invalide/)
  refused({ tables: ['_catalogue_items_v'] }, /invalide/)
  refused({ tables: ['catalogue_entries'], extensions: ['pg trgm'] }, /invalide/)
  refused({ tables: ['catalogue_entries', 'catalogue_entries'] }, /deux fois/)
  // The table of a collection (its slug snake-cased), its relations, and Payload's own.
  for (const table of ['catalogue_items', 'catalogue_items_rels', 'payload_jobs'])
    refused({ tables: [table] }, /table de Payload/)
  assert.throws(
    () =>
      resolveModules([
        search,
        { name: 'copy', dependsOn: [], readModels: { tables: ['catalogue_entries'] } },
      ]),
    /search et copy/,
  )
  assert.equal(payloadTableName({ slug: 'orderSettings' }), 'order_settings')
  assert.equal(payloadTableName({ slug: 'x', dbName: 'kept_name' }), 'kept_name')
})

void test('read models: the schema checks leave out the declared tables, and only them', async () => {
  assert.equal(readModelTablesFilter([]), undefined)
  const filter = readModelTablesFilter(['catalogue_entries'])
  assert.deepEqual(filter, ['!catalogue_entries'])
  assert.equal(comparedBySchemaChecks('catalogue_entries', filter), false)
  assert.equal(comparedBySchemaChecks('orders', filter), true)
  assert.equal(comparedBySchemaChecks('catalogue_entries', undefined), true)
  // drizzle-kit's filter keeps the tables out, not their sequences: those a read model owns stay.
  assert.deepEqual(
    withoutReadModelSequences(
      ['DROP SEQUENCE "public"."catalogue_entries_id_seq";', 'DROP SEQUENCE "public"."stray_seq";'],
      ['catalogue_entries_id_seq'],
    ),
    ['DROP SEQUENCE "public"."stray_seq";'],
  )
  // A declared table or extension the base lacks is said, so a declaration hides no drift.
  const base = new Set(['catalogue_entries', 'pg_trgm'])
  const query = (_text: string, values: readonly string[]) =>
    Promise.resolve(
      (values[0] ?? '')
        .split(',')
        .filter((name) => base.has(name))
        .map((name) => ({ name })),
    )
  assert.deepEqual(
    await missingReadModels(query, { tables: ['catalogue_entries'], extensions: ['pg_trgm'] }),
    [],
  )
  assert.deepEqual(
    await missingReadModels(query, {
      tables: ['catalogue_entries', 'gone'],
      extensions: ['unaccent'],
    }),
    ['table gone', 'extension unaccent'],
  )
})
