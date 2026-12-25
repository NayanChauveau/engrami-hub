// The `@slot/EmailLayout` slot: a site lays out its emails its own way (its mockups), the kit keeps
// its layout otherwise. The core and the modules never import a slot: src/payload.config.ts reads it
// and hands it to the core (configureEmailLayout), which every email goes through.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { EmailDocument } from '../src/core/domain/email-document'
import {
  configureEmailLayout,
  kitEmailLayout,
  renderEmailHtml,
  type EmailLayout,
} from '../src/core/email/layout'
import { defaultEmailTheme } from '../src/core/email/theme'
import { emailLayout as kitDefault } from '../src/core/slots/EmailLayout'

const brand = { name: 'Atelier', domain: 'shop.example.test' }
const document: EmailDocument = {
  locale: 'fr',
  preheader: 'Merci',
  eyebrow: 'Ta commande',
  title: 'Commande confirmée',
  intro: 'Bonjour.',
  sections: [{ rows: [['Total', '41,00 €']], totalRow: true }],
  action: { label: 'Suivre ma commande', url: 'https://shop.example.test/suivi' },
  notes: [],
  signature: { label: 'Atelier', url: 'https://shop.example.test' },
}

afterEach(() => {
  configureEmailLayout(null)
})

void test('without a site layout, every email keeps the kit layout', () => {
  assert.equal(kitDefault, null)
  configureEmailLayout(kitDefault)
  assert.equal(
    renderEmailHtml(document, brand, defaultEmailTheme),
    kitEmailLayout(document, brand, defaultEmailTheme),
  )
})

void test('a site layout receives the same document, brand and theme, for every email', () => {
  const seen: Parameters<EmailLayout>[] = []
  configureEmailLayout((doc, mark, theme) => {
    seen.push([doc, mark, theme])
    return `<p>${doc.title}</p>`
  })
  assert.equal(renderEmailHtml(document, brand, defaultEmailTheme), '<p>Commande confirmée</p>')
  assert.deepEqual(seen[0], [document, brand, defaultEmailTheme])
  configureEmailLayout(null)
  assert.match(renderEmailHtml(document, brand, defaultEmailTheme), /^<!doctype html>/)
})

void test('src/payload.config.ts hands the site slot to the core, before the configuration', () => {
  const config = readFileSync('src/payload.config.ts', 'utf8')
  assert.match(config, /import \{ emailLayout \} from '@slot\/EmailLayout'/)
  assert.ok(config.indexOf('configureEmailLayout(emailLayout)') < config.indexOf('export default'))
})
