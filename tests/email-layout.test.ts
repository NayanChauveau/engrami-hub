import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { EmailDocument } from '../src/core/domain/email-document'
import {
  emailFrame,
  renderEmailHtml,
  renderEmailText,
  siteEmailTheme,
} from '../src/core/email/layout'
import { defaultEmailTheme, resolveEmailTheme } from '../src/core/email/theme'
import { parseSite } from '../src/core/site'

const brand = { name: 'Atelier', domain: 'shop.example.test' }
const raw = () => JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>

const document = (extra: Partial<EmailDocument> = {}): EmailDocument => ({
  locale: 'fr',
  preheader: 'Merci',
  eyebrow: 'Votre commande',
  title: 'Commande confirmée',
  intro: 'Bonjour.',
  sections: [],
  action: { label: 'Suivre', url: 'https://shop.example.test/suivi' },
  notes: [],
  signature: { label: 'Atelier', url: 'https://shop.example.test' },
  ...extra,
})

/** A document without action nor signature. */
const bare = (extra: Partial<EmailDocument> = {}): EmailDocument => {
  const { action: _action, signature: _signature, ...rest } = document(extra)
  return rest
}

const custom = resolveEmailTheme({
  wordmark: 'atelier',
  wordmarkItalic: true,
  titleItalic: true,
  serif: "'Instrument Serif', Georgia, serif",
  sans: "'Inter Tight', Arial, sans-serif",
  radius: 0,
  colors: {
    page: '#ffffff',
    card: '#ffffff',
    text: '#111111',
    muted: '#555555',
    border: '#e2e0db',
    button: '#111111',
    buttonText: '#ffffff',
    accent: '#111111',
  },
})

void test('without an email setting, the emails keep the starter look', () => {
  assert.deepEqual(resolveEmailTheme(undefined), defaultEmailTheme)
  const html = renderEmailHtml(document(), brand, defaultEmailTheme)
  assert.match(html, /background:#34492f/)
  assert.match(html, />Atelier</)
  assert.match(html, /border-radius:6px/)
})

void test('the email setting sets the colours, fonts, wordmark and corners', () => {
  const html = renderEmailHtml(document(), brand, custom)
  assert.doesNotMatch(html, /#34492f|#f6f3ed|#fffdf8/)
  assert.match(html, /background:#111111/)
  assert.match(html, /font-style:italic[^>]*>atelier</)
  assert.match(html, /Instrument Serif/)
  assert.doesNotMatch(html, /border-radius:[1-9]/)
  assert.match(html, /<h1[^>]*font-style:italic/)
})

void test('a partial setting keeps the starter values it does not give', () => {
  const theme = resolveEmailTheme({ colors: { button: '#000000' } })
  assert.equal(theme.colors.button, '#000000')
  assert.equal(theme.colors.page, defaultEmailTheme.colors.page)
  assert.equal(theme.radius, defaultEmailTheme.radius)
})

void test('the site configuration accepts the email setting and refuses a broken one', () => {
  const config = raw()
  config['email'] = { wordmark: 'atelier', colors: { button: '#111111' }, radius: 0 }
  assert.equal(parseSite(config).email?.wordmark, 'atelier')
  const broken: unknown[] = [
    { colors: { button: 'red' } },
    { colors: { button: '#111' } },
    { serif: 'Georgia" onload="x' },
    { radius: -1 },
    { unknown: true },
  ]
  for (const email of broken) {
    const bad = raw()
    bad['email'] = email
    assert.throws(() => parseSite(bad), /site\.config\.json: email/, JSON.stringify(email))
  }
})

void test('image, item and card are drawn and escaped; the plain text keeps the item', () => {
  const html = renderEmailHtml(
    document({
      image: { url: 'https://shop.example.test/photo?a=1&b=2', alt: 'Marée <basse>' },
      item: { by: 'Léa Moreau', title: 'Marée basse IV, 2026', meta: 'Huile sur toile' },
      card: {
        image: { url: 'https://shop.example.test/vignette', alt: 'Vignette' },
        label: 'Certificat d’authenticité',
        title: 'Marée basse IV',
        meta: 'N° LM-2026-014 · 1 200 €',
      },
    }),
    brand,
    custom,
  )
  assert.match(
    html,
    /<img src="https:\/\/shop\.example\.test\/photo\?a=1&amp;b=2" alt="Marée &lt;basse&gt;"/,
  )
  assert.match(html, /Léa Moreau/)
  assert.match(html, /font-style:italic[^>]*>Marée basse IV, 2026</)
  assert.match(html, /Certificat d’authenticité/)
  assert.match(html, /N° LM-2026-014 · 1 200 €/)
  assert.match(html, /src="https:\/\/shop\.example\.test\/vignette"/)
  // The item carries the title: no second heading.
  assert.doesNotMatch(html, /<h1/)
  const text = renderEmailText(
    document({
      image: { url: 'https://shop.example.test/photo', alt: 'Photo' },
      item: { by: 'Léa Moreau', title: 'Marée basse IV', meta: 'Huile sur toile' },
      card: { label: 'Certificat', title: 'Marée basse IV', meta: 'N° LM-2026-014' },
    }),
  )
  assert.match(text, /Léa Moreau\nMarée basse IV\nHuile sur toile/)
  assert.match(text, /Certificat\nMarée basse IV\nN° LM-2026-014/)
  assert.doesNotMatch(text, /photo/)
})

void test('a secondary action is an outlined button; a large title and a code are drawn', () => {
  const html = renderEmailHtml(
    document({
      titleLarge: true,
      code: '482913',
      action: { label: 'Voir la vente', url: 'https://x.test/v', variant: 'secondary' },
    }),
    brand,
    custom,
  )
  assert.match(html, /border:1px solid #111111;background:#ffffff/)
  assert.match(html, /font-size:44px/)
  assert.match(html, /letter-spacing:8px[^>]*>482913</)
  assert.match(renderEmailText(document({ code: '482913' })), /\n482913\n/)
})

void test('without signature nor eyebrow, the email has no link of its own', () => {
  const html = renderEmailHtml(bare({ eyebrow: '' }), brand, custom)
  assert.doesNotMatch(html, /https?:\/\//)
  assert.doesNotMatch(renderEmailText(bare()), /https?:/)
})

void test('the frame wraps a free body in the same look', () => {
  const html = emailFrame(
    { lang: 'fr', title: 'Invitation', preheader: 'Bonjour', body: '<p>x</p>' },
    brand,
    custom,
  )
  assert.match(html, /<html lang="fr">/)
  assert.match(html, />atelier</)
  assert.match(html, /<p>x<\/p>/)
})

void test('the administration emails share the envelope', async () => {
  const { invitationEmail } = await import('../src/core/admin/invitations')
  const { totpResetEmail } = await import('../src/core/admin/password-links')
  for (const email of [
    invitationEmail({ name: '<b>Alice</b>', link: 'https://shop.example.test/admin/reset/t' }),
    totpResetEmail({ name: 'Alice', link: 'https://shop.example.test/admin/reset/t' }),
  ]) {
    assert.match(email.html, /<meta name="color-scheme" content="light">/)
    assert.match(email.html, /<hr /)
    assert.match(
      email.html,
      /<a href="https:\/\/shop\.example\.test\/admin\/reset\/t" style="display:block;padding:16px/,
    )
    assert.doesNotMatch(email.html, /<b>Alice/)
  }
})

void test('an empty introduction draws nothing', () => {
  const html = renderEmailHtml(document({ intro: '' }), brand, custom)
  assert.doesNotMatch(html, /<p[^>]*><\/p>/)
  assert.doesNotMatch(renderEmailText(document({ intro: '' })), /\n\n\n/)
})

void test('the plain text opens with the heading, or with the item that carries it', () => {
  assert.match(renderEmailText(document({ title: 'Vendu !' })), /^Vendu !\n\nBonjour\./)
  const item = renderEmailText(
    document({ item: { by: 'Léa Moreau', title: 'Marée basse IV', meta: 'Huile' } }),
  )
  assert.match(item, /^Léa Moreau\nMarée basse IV\nHuile\n\n/)
})

void test('K8b: a second action, for an email with two answers, is a quiet button under the first, in the HTML and the plain text', () => {
  const doc = document({
    action: { label: 'C’est bien moi', url: 'https://shop.example.test/oui?t=1&u=2' },
    secondAction: { label: 'Ce n’est pas moi', url: 'https://shop.example.test/non?t=1&u=2' },
  })
  const html = renderEmailHtml(doc, brand)
  const first = html.indexOf('C’est bien moi')
  const second = html.indexOf('Ce n’est pas moi')
  assert.ok(first > 0 && second > first, 'the second under the first')
  assert.match(html, /href="https:\/\/shop\.example\.test\/non\?t=1&amp;u=2"/)
  // Outlined, as a secondary action: the card's background, a border of the text colour, in the
  // site's own email theme (site.config.json `email`), which renderEmailHtml draws with.
  const theme = siteEmailTheme
  const secondCell = html.slice(html.lastIndexOf('<td', second), second)
  assert.match(
    secondCell,
    new RegExp(`border:1px solid ${theme.colors.text};background:${theme.colors.card};`),
  )
  assert.match(
    renderEmailText(doc),
    /C’est bien moi :\nhttps:\/\/shop\.example\.test\/oui\?t=1&u=2\n\nCe n’est pas moi :\nhttps:\/\/shop\.example\.test\/non\?t=1&u=2/,
  )
})

void test('K8b: without a second action, nothing changes', () => {
  const doc = document()
  assert.equal(renderEmailHtml(doc, brand).includes('undefined'), false)
  assert.equal(renderEmailText(doc).includes('undefined'), false)
})

void test('a section may carry an image: above its heading, full width, its alt escaped; the plain text leaves it out', () => {
  const doc = document({
    sections: [
      {
        image: {
          url: 'https://shop.example.test/media/vue.jpg?w=1&h=2',
          alt: 'Vue « l\'atelier » <nuit> & "jour"',
        },
        heading: 'Avant tout le monde',
        lines: ['Trois jours pour regarder.'],
      },
    ],
  })
  const html = renderEmailHtml(doc, brand)
  const image = html.indexOf('<img src="https://shop.example.test/media/vue.jpg?w=1&amp;h=2"')
  const heading = html.indexOf('Avant tout le monde')
  assert.ok(image > 0, 'the section’s image is drawn')
  assert.ok(heading > image, 'above the section’s heading')
  const tag = html.slice(image, html.indexOf('>', image) + 1)
  assert.match(tag, /alt="Vue « l&#39;atelier » &lt;nuit&gt; &amp; &quot;jour&quot;"/)
  assert.match(tag, /width:100%;height:auto;/)
  // In the section's own cell, like its heading.
  assert.equal(html.lastIndexOf('<td', image), html.lastIndexOf('<td', heading))
  const text = renderEmailText(doc)
  assert.match(text, /Avant tout le monde/)
  assert.equal(text.includes('vue.jpg'), false)
  assert.equal(text.includes('atelier'), false)
})

void test('without a section image, the section draws no image', () => {
  const doc = document({ sections: [{ heading: 'Récapitulatif', lines: ['Une ligne.'] }] })
  assert.equal(renderEmailHtml(doc, brand).includes('<img'), false)
})
