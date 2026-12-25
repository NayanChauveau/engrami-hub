import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { siteEmailTheme } from '../src/core/email/layout'

// Engrami: the look of its emails is set by the `email` section of site.config.json (the kit's
// layout, src/core/email/layout.ts), and follows the light theme of src/styles/theme.css.

void test('the email theme is the light theme of theme.css', () => {
  const css = readFileSync('src/styles/theme.css', 'utf8')
  const light = css.slice(0, css.indexOf('}'))
  const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(light)?.[1]?.trim()
  const { colors } = siteEmailTheme
  assert.equal(colors.page, token('background'))
  assert.equal(colors.card, token('card'))
  assert.equal(colors.border, token('border'))
  assert.equal(colors.text, token('foreground'))
  assert.equal(colors.muted, token('muted-foreground'))
  assert.equal(colors.button, token('primary'))
  assert.equal(colors.buttonText, token('primary-foreground'))
})
