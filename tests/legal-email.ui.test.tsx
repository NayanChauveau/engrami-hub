import './support/dom'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { site } from '../src/core/site'
import { LegalRichText } from '../src/site/LegalRichText'
import { engramiLegalTexts, legalRichText } from '../src/site/legal-texts'

const domain = site.identity.domain
const address = `bonjour@${domain}`
const privacy = legalRichText(engramiLegalTexts.fr.privacy.body)

// Scraping bots read the HTML the server sends: the contact address is never in it, as a link or
// as text. The visitor reads "bonjour (arobase) <domain>" until the page is hydrated.
void test('legal page: the server HTML holds no contact address and no mailto link', () => {
  const html = renderToString(<LegalRichText data={privacy} atLabel="arobase" />)
  assert.ok(!html.includes(address), 'address in clear text')
  assert.ok(!html.includes('mailto:'), 'mailto link')
  assert.ok(html.includes(`bonjour (arobase) ${domain}`), html)
  // The rest of the text is still there, around the address.
  assert.ok(html.includes('Nayan Chauveau, éditeur d’Engrami. Contact : '), html)
})

void test('legal page: once hydrated, the address is a mailto link', async () => {
  const element = <LegalRichText data={privacy} atLabel="arobase" />
  const container = document.createElement('div')
  container.innerHTML = renderToString(element)
  document.body.append(container)
  await act(async () => {
    hydrateRoot(container, element)
    await Promise.resolve()
  })
  const links = [...container.querySelectorAll('a')]
  assert.ok(links.length > 0, 'mailto links after hydration')
  for (const link of links) {
    assert.equal(link.getAttribute('href'), `mailto:${address}`)
    assert.equal(link.textContent, address)
  }
  assert.ok(!container.textContent.includes('(arobase)'))
  container.remove()
})

void test('legal page: a mailto link typed in the admin is not sent as a link either', () => {
  const data = legalRichText(['Écrivez-nous.'])
  const paragraph = data.root.children[0] as unknown as { children: unknown[] }
  paragraph.children = [
    {
      type: 'link',
      version: 3,
      direction: 'ltr',
      format: '',
      indent: 0,
      fields: { url: `mailto:${address}`, linkType: 'custom', newTab: false },
      children: [
        {
          type: 'text',
          text: address,
          detail: 0,
          format: 1,
          mode: 'normal',
          style: '',
          version: 1,
        },
      ],
    },
  ]
  const html = renderToString(<LegalRichText data={data} atLabel="at" />)
  assert.ok(!html.includes(address) && !html.includes('mailto:'), html)
  assert.ok(html.includes(`bonjour (at) ${domain}`), html)
})

void test('legal page: other text and links render as before', () => {
  const data = legalRichText(['Sans adresse ici.'])
  const paragraph = data.root.children[0] as unknown as { children: unknown[] }
  paragraph.children.push({
    type: 'link',
    version: 3,
    direction: 'ltr',
    format: '',
    indent: 0,
    fields: { url: 'https://example.test/', linkType: 'custom', newTab: false },
    children: [
      {
        type: 'text',
        text: 'un lien',
        detail: 0,
        format: 1,
        mode: 'normal',
        style: '',
        version: 1,
      },
    ],
  })
  const html = renderToString(<LegalRichText data={data} atLabel="arobase" />)
  assert.ok(html.includes('Sans adresse ici.'))
  assert.ok(html.includes('<a href="https://example.test/"><strong>un lien</strong></a>'), html)
})

// The address is joined in the browser from its two parts: the client code holds no address.
void test('the obfuscated address component holds no address of its own', () => {
  const source = readFileSync('src/site/ui/ObfuscatedEmail.tsx', 'utf8')
  assert.ok(source.startsWith("'use client'"))
  assert.ok(!/[\w.+-]+@[\w-]+\.\w+/.test(source), 'an address in the client source')
})
