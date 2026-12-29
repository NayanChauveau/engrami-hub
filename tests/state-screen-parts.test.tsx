import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ErrorFrame } from '../src/core/slots/ErrorFrame'
import { NotFoundFrame } from '../src/core/slots/NotFoundFrame'

// The 404 and the error page hand their frame their parts (the site's name, the title, the text,
// the way back or « Réessayer »), next to the content the kit draws itself. A site's frame may then
// compose its own page from the parts (its header, its layout, its link); the kit's default frames
// keep drawing the content as before, so a site without its own frame sees no change.

const notFoundParts = {
  siteName: 'Site',
  title: 'Cette page est introuvable.',
  text: 'Le lien est peut-être incorrect.',
  back: { href: '/fr', label: 'Revenir à l’accueil' },
}

void test('the default 404 frame draws the kit’s content as before, its parts unused', () => {
  const html = renderToStaticMarkup(
    <NotFoundFrame locale="fr" parts={notFoundParts}>
      <h1>contenu du kit</h1>
    </NotFoundFrame>,
  )
  assert.equal(html, '<main class="state-screen"><h1>contenu du kit</h1></main>')
})

void test('the default error frame draws the kit’s content as before, its parts unused', () => {
  const html = renderToStaticMarkup(
    <ErrorFrame
      locale="fr"
      parts={{
        siteName: 'Site',
        title: 'Une erreur est survenue.',
        text: 'Réessayez.',
        retry: { label: 'Réessayer', onRetry: () => undefined },
      }}
    >
      <h1>contenu du kit</h1>
    </ErrorFrame>,
  )
  assert.equal(html, '<main class="state-screen"><h1>contenu du kit</h1></main>')
})

void test('the 404 hands its frame the site’s name, its title, its text and its way back', () => {
  const page = readFileSync('src/app/(frontend)/[locale]/not-found.tsx', 'utf8')
  assert.match(page, /parts=\{\{/)
  assert.match(page, /siteName: site\.identity\.displayName/)
  assert.match(page, /title: t\.notFound/)
  assert.match(page, /text: t\.notFoundText/)
  assert.match(page, /back: \{ href: `\/\$\{locale\}`, label: t\.back \}/)
})

void test('the 404 keeps its title when a site’s frame composes its page from the parts', () => {
  // A frame drawing only `parts` drops `children`: the title is drawn outside the frame, never in it
  // (a site's own 404 page had no <title>: axe's document-title, 29 December 2026).
  const page = readFileSync('src/app/(frontend)/[locale]/not-found.tsx', 'utf8')
  const title = page.indexOf('<title>')
  assert.ok(title > -1, 'a <title>')
  assert.ok(title < page.indexOf('<NotFoundFrame'), 'the <title> before the frame, outside it')
  // The kit's own way back, an internal link: its arrow before the text, never « ↗ ».
  assert.match(page, /<span aria-hidden="true">← <\/span>/)
})

void test('the error page hands its frame the site’s name, its title, its text and « Réessayer »', () => {
  const page = readFileSync('src/app/(frontend)/[locale]/error.tsx', 'utf8')
  assert.match(page, /parts=\{\{/)
  assert.match(page, /siteName: displayName/)
  assert.match(page, /title: t\.errorTitle/)
  assert.match(page, /text: t\.errorText/)
  assert.match(page, /retry: \{ label: t\.retry, onRetry: retry \}/)
})
