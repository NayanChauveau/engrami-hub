import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { ContactEmail, emailParts } from '../src/core/ui/ContactEmail'
import { ObfuscatedEmail } from '../src/core/ui/ObfuscatedEmail'

const address = 'bonjour@atelier-test.fr'
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

void test('emailParts splits a public address at its last @, and refuses anything else', () => {
  assert.deepEqual(emailParts(' bonjour@atelier-test.fr '), {
    user: 'bonjour',
    domain: 'atelier-test.fr',
  })
  assert.deepEqual(emailParts('"a@b"@example.test'), { user: '"a@b"', domain: 'example.test' })
  for (const value of [null, undefined, '', 'bonjour', '@example.test', 'bonjour@'])
    assert.equal(emailParts(value), null, String(value))
})

void test('the server HTML holds neither the address nor a mailto link, in both languages', () => {
  for (const [locale, at] of [
    ['fr', 'arobase'],
    ['en', 'at'],
  ] as const) {
    const html = renderToString(ContactEmail({ email: address, locale }))
    assert.ok(!html.includes(address), html)
    assert.ok(!html.includes('mailto:'), html)
    assert.ok(!html.includes('@'), html)
    assert.match(html, new RegExp(`bonjour \\(${at}\\) atelier-test\\.fr`))
  }
  assert.equal(ContactEmail({ email: 'pas une adresse', locale: 'fr' }), null)
})

void test('once hydrated, the browser shows a mailto link to the whole address', async () => {
  const element = <ObfuscatedEmail user="bonjour" domain="atelier-test.fr" at="arobase" />
  const container = document.createElement('p')
  container.innerHTML = renderToString(element)
  document.body.append(container)
  assert.equal(container.querySelector('a'), null, 'No link before hydration')
  const errors: unknown[] = []
  await act(async () => {
    root = hydrateRoot(container, element, { onRecoverableError: (error) => errors.push(error) })
    await Promise.resolve()
  })
  assert.deepEqual(errors, [], 'Hydration without mismatch')
  const link = container.querySelector('a')
  assert.ok(link, container.innerHTML)
  assert.equal(link.getAttribute('href'), `mailto:${address}`)
  assert.equal(link.textContent, address)
})
