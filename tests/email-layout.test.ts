import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invitationEmail } from '../src/core/admin/invitations'
import { totpResetEmail } from '../src/core/admin/password-links'
import { emailButton, emailLayout, emailParagraph } from '../src/core/email/layout'
import { emailTheme } from '../src/core/email/theme'
import { readFileSync } from 'node:fs'

void test('email layout: the site theme (colours, font), a button, escaped text', () => {
  assert.equal(emailTheme.primary, '#4f46e5')
  const html = emailLayout({
    lang: 'fr',
    title: 'Titre <b>',
    siteName: 'Engrami',
    body: emailParagraph('Bonjour & bienvenue') + emailButton('https://x.test/?a=1&b=2', 'Ouvrir'),
  })
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<html lang="fr">/)
  assert.ok(html.includes('Titre &lt;b&gt;'))
  assert.ok(html.includes('Bonjour &amp; bienvenue'))
  assert.ok(html.includes('href="https://x.test/?a=1&amp;b=2"'))
  assert.ok(html.includes(`background:${emailTheme.primary}`))
  assert.ok(html.includes(emailTheme.font))
  assert.ok(html.includes(`background:${emailTheme.background}`))
})

void test('the administrator emails are laid out too, with a button for their link', () => {
  for (const email of [
    invitationEmail({ name: 'Camille', link: 'https://engrami.test/admin/reset/abc' }),
    totpResetEmail({ name: 'Camille', link: 'https://engrami.test/admin/reset/abc' }),
  ]) {
    assert.match(email.html, /^<!doctype html>/)
    assert.ok(email.html.includes(`background:${emailTheme.primary}`), email.subject)
    assert.ok(email.html.includes('href="https://engrami.test/admin/reset/abc"'))
    assert.ok(email.html.includes('Bonjour Camille') && email.html.includes('Hello Camille'))
  }
})

void test('the email theme is the light theme of theme.css', () => {
  const css = readFileSync('src/styles/theme.css', 'utf8')
  const light = css.slice(0, css.indexOf('}'))
  const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(light)?.[1]?.trim()
  assert.equal(emailTheme.background, token('background'))
  assert.equal(emailTheme.card, token('card'))
  assert.equal(emailTheme.border, token('border'))
  assert.equal(emailTheme.text, token('foreground'))
  assert.equal(emailTheme.muted, token('muted-foreground'))
  assert.equal(emailTheme.primary, token('primary'))
  assert.equal(emailTheme.primaryText, token('primary-foreground'))
})
