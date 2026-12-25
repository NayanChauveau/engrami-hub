import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Payload } from 'payload'
import { LinkedNameCell } from '../src/core/admin/components/LinkedNameCell'
import { eurosCell, linkedNameCell } from '../src/core/payload/fields/admin-cells'

const payload = (documents: Record<string, unknown>[]) =>
  ({
    config: { routes: { admin: '/admin' } },
    find: ({ where }: { where: Record<string, { equals: string }> }) => {
      const [field, { equals }] = Object.entries(where)[0] as [string, { equals: string }]
      return Promise.resolve({
        docs: documents.filter((document) => String(document[field]) === equals),
      })
    },
  }) as unknown as Payload

const render = async (props: Parameters<typeof LinkedNameCell>[0]) =>
  renderToStaticMarkup(await LinkedNameCell(props))

void test('an id column shows the name of its document, linked to it', async () => {
  const props = {
    payload: payload([{ id: 12, artistName: 'Lise Marchal', authUserId: 'u-1' }]),
    collection: 'artists',
    title: 'artistName',
  }
  assert.equal(
    await render({ ...props, cellData: '12' }),
    '<a href="/admin/collections/artists/12">Lise Marchal</a>',
  )
  // The first column opens the row's own document: Payload leaves that link to a custom cell
  // (4 December 2026, the payment links and payouts could no longer be opened from their list).
  const row = { collectionSlug: 'sale-links', rowData: { id: 3 } }
  assert.equal(
    await render({ ...props, ...row, cellData: 12, link: true }),
    '<a href="/admin/collections/sale-links/3">Lise Marchal</a>',
  )
  assert.equal(
    await render({ ...props, ...row, cellData: '99', link: true }),
    '<a href="/admin/collections/sale-links/3">99</a>',
  )
  assert.equal(
    await render({ ...props, ...row, cellData: null, link: true }),
    '<a href="/admin/collections/sale-links/3">—</a>',
  )
  // A collection's own address for its documents (`formatDocURL`) wins.
  assert.equal(
    await render({ ...props, ...row, cellData: 12, link: true, linkURL: '/admin/ailleurs/3' }),
    '<a href="/admin/ailleurs/3">Lise Marchal</a>',
  )
  // Gone, or never set: the id as it is, or a dash.
  assert.equal(await render({ ...props, cellData: '99' }), '<span>99</span>')
  assert.equal(await render({ ...props, cellData: null }), '<span>—</span>')
  // Matched on another field of the document, linked to its id.
  assert.equal(
    await render({ ...props, by: 'authUserId', cellData: 'u-1' }),
    '<a href="/admin/collections/artists/12">Lise Marchal</a>',
  )
})

void test('the cell helpers point to components of the core', () => {
  assert.equal(eurosCell.Cell, '/core/admin/components/cells#EurosCell')
  assert.deepEqual(linkedNameCell('artists', 'artistName').Cell.serverProps, {
    collection: 'artists',
    title: 'artistName',
  })
  assert.deepEqual(linkedNameCell('customers', 'email', 'authUserId').Cell.serverProps, {
    collection: 'customers',
    title: 'email',
    by: 'authUserId',
  })
})
