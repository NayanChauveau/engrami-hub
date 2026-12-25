import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { AdminLinks } from '@/core/admin/components/AdminLinks'

void test('the site pages of the menu are drawn like Payload entries, none by default', () => {
  assert.equal(renderToStaticMarkup(<AdminLinks links={[]} />), '')
  const html = renderToStaticMarkup(
    <AdminLinks links={[{ href: '/admin/rapport', label: 'Rapport' }]} />,
  )
  assert.equal(
    html,
    '<div class="admin-links"><a class="nav__link" href="/admin/rapport"><span class="nav__link-label">Rapport</span></a></div>',
  )
  assert.throws(() =>
    renderToStaticMarkup(<AdminLinks links={[{ href: '/admin/', label: 'X' }]} />),
  )
})
