// The checks of pnpm audits that read the schema without a database: filtered fields without an
// index (scripts/qualite/index-base.mjs) and tables without a purge (scripts/qualite/conservation.mjs).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  globalTables,
  KIT_KEPT,
  ownTables,
  purgedTables,
  unmanaged,
} from '../scripts/qualite/conservation.mjs'
import { filteredFields, missingIndexes, schemaOf, snake } from '../scripts/qualite/index-base.mjs'

const column = (name: string) => ({ expression: name, isExpression: false })
const snapshot = {
  tables: {
    'public.orders': {
      name: 'orders',
      columns: { id: {}, payment_id: {}, reference: {}, customer_email: {}, created_at: {} },
      indexes: { orders_reference_idx: { columns: [column('reference')] } },
      uniqueConstraints: {},
    },
    'public.follows': {
      name: 'follows',
      columns: { id: {}, email: {}, since: {} },
      indexes: { follows_email_idx: { columns: [column('email'), column('since')] } },
    },
    'public.sale_links': { name: 'sale_links', columns: { id: {}, status: {} }, indexes: {} },
    'public.orders_lines': { name: 'orders_lines', columns: { _parent_id: {}, id: {} } },
    'public.media_locales': { name: 'media_locales', columns: { id: {} } },
    'public.payload_jobs': { name: 'payload_jobs', columns: { id: {} } },
    'public.site_settings': { name: 'site_settings', columns: { id: {} } },
    'public.push_messages': { name: 'push_messages', columns: { id: {} } },
  },
}

void test('names: a field and a slug become their column and table', () => {
  assert.equal(snake('paymentId'), 'payment_id')
  assert.equal(snake('customer.email'), 'customer_email')
  assert.equal(snake('sale-links'), 'sale_links')
})

void test('the schema: the snapshot’s leading index columns, then what the migrations create or drop', () => {
  const schema = schemaOf(snapshot, [
    {
      name: '20261210_b.ts',
      text: 'export async function up() { sql`DROP INDEX IF EXISTS "orders_paid_idx";` }\nexport async function down() { sql`CREATE INDEX "x" ON "orders" ("customer_email")` }',
    },
    {
      name: '20261209_a.ts',
      text: 'export async function up() { sql`CREATE INDEX "orders_paid_idx" ON "orders" USING btree ("payment_id"); CREATE UNIQUE INDEX IF NOT EXISTS "f" ON "public"."sale_links" ("status")` }',
    },
  ])
  assert.deepEqual([...(schema.get('orders')?.indexed ?? [])].sort(), ['id', 'reference'])
  assert.deepEqual([...(schema.get('follows')?.indexed ?? [])].sort(), ['email', 'id'])
  assert.ok(schema.get('sale_links')?.indexed.has('status'))
})

void test('the fields: each call’s where and sort, a helper’s slug, a file with one collection gives it all', () => {
  const fields = filteredFields(
    [
      {
        path: 'a.ts',
        text: "find({ collection: 'orders', where: { paymentId: { equals: id } } })\nfind({ collection: 'follows', where, sort: ['-since', 'email'] })",
      },
      {
        path: 'b.ts',
        text: "const byEmail = (e) => ({ 'customer.email': { equals: e } })\nfind({ collection: 'orders', where: byEmail(e) })",
      },
      {
        path: 'c.ts',
        text: "await find('follows', { email: { equals: e } }, 'since')\nt('fr', { locale: { equals: 1 } })",
      },
    ],
    (slug) => slug === 'follows',
  )
  assert.deepEqual(
    fields.map((f) => `${f.collection}.${f.field} ${f.where}`),
    [
      'orders.paymentId a.ts:1',
      'follows.since a.ts:2',
      'follows.email a.ts:2',
      'orders.customer.email b.ts:1',
      'follows.email c.ts:1',
      // One collection in the file: every key is its own (a real column or left out later).
      'follows.locale c.ts:2',
    ],
  )
})

void test('only the real columns without a leading index, every place listed once', () => {
  const schema = schemaOf(snapshot)
  const { filtered, missing } = missingIndexes(schema, [
    { collection: 'orders', field: 'paymentId', where: 'a.ts:1' },
    { collection: 'orders', field: 'paymentId', where: 'a.ts:1' },
    { collection: 'orders', field: 'paymentId', where: 'b.ts:9' },
    { collection: 'orders', field: 'reference', where: 'a.ts:2' },
    { collection: 'orders', field: 'lines', where: 'a.ts:3' },
    { collection: 'follows', field: 'since', where: 'c.ts:1' },
    { collection: 'follows', field: 'email', where: 'c.ts:1' },
    { collection: 'unknown', field: 'x', where: 'c.ts:2' },
  ])
  assert.equal(filtered, 4)
  assert.deepEqual(missing, [
    { table: 'follows', colonne: 'since', endroits: ['c.ts:1'] },
    { table: 'orders', colonne: 'payment_id', endroits: ['a.ts:1', 'b.ts:9'] },
  ])
})

void test('the tables that grow: no rows of another table, no global, no Payload table', () => {
  const globals = globalTables([
    { path: 'g.ts', text: "export const S: GlobalConfig = {\n  slug: 'site-settings',\n}" },
    {
      path: 'h.ts',
      text: "const SLUG = 'review-account'\nfunction g(): GlobalConfig {\n  return { slug: SLUG }\n}",
    },
  ])
  assert.deepEqual([...globals].sort(), ['review_account', 'site_settings'])
  assert.deepEqual(ownTables(snapshot, globals), [
    'follows',
    'orders',
    'push_messages',
    'sale_links',
  ])
})

void test('purged: deleted in a file that compares a date, never by the test-data purge', () => {
  const purged = purgedTables([
    {
      path: 'src/conservation-store.ts',
      text: "const before = (f, d) => ({ [f]: { less_than: d } })\nremove('sale-links', before('createdAt', d))\nawait payload.delete({ collection: 'follows', id })",
    },
    {
      path: 'src/core/payload/purge-test-data.ts',
      text: "payload.delete({ collection: 'push-messages', where: { createdAt: { less_than: x } } })",
    },
    {
      path: 'src/push.ts',
      text: "payload.delete({ collection: 'push-messages', where: { token: { equals: t } } })",
    },
  ])
  assert.deepEqual([...purged].sort(), ['follows', 'sale_links'])
  assert.deepEqual(
    unmanaged(['follows', 'orders', 'push_messages', 'money_movements'], purged, {
      ...KIT_KEPT,
      'money-movements': 'journal de l’argent',
    }),
    ['push_messages'],
  )
})

void test('totp_attempts is kept by the kit on purpose: one row per administrator, gone with the account', () => {
  // payload-totp writes one row per user, under the user's id, without a date: a purge by age would
  // reset an attacker's count. The row goes with the account (Users afterDelete, CPT-037).
  assert.match(KIT_KEPT.totp_attempts, /administrateur/)
  assert.deepEqual(unmanaged(['totp_attempts'], new Set(), KIT_KEPT), [])
})
