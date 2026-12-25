import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messages } from '../src/core/i18n/messages'
import { hasPlainLetters, pseudoText, pseudoTexts } from '../packages/i18n/src/pseudo.ts'
import { pseudoOn, textes } from '../src/core/i18n/textes'

// The pseudo-language (packages/i18n/src/pseudo.ts), off by default: a site turns it on for a test
// with NEXT_PUBLIC_PSEUDO_LANGUE=1, never in production.

void test('a word is accented, bracketed and about 40 % longer, with no plain letter left', () => {
  assert.equal(pseudoText('Vendre'), '[Ṽėńḓŕė ~~~]')
  const sentence = 'Œuvre déjà réservée à Noël, ça coûte'
  const pseudo = pseudoText(sentence)
  assert.ok(pseudo.length >= sentence.length * 1.35, pseudo)
  assert.equal(hasPlainLetters(pseudo), false)
  assert.equal(hasPlainLetters(sentence), true)
})

void test('placeholders, links, addresses, paths, values and texts without letters stay', () => {
  assert.match(
    pseudoText('Bonjour {name}, voir https://exemple.fr/fr'),
    /\{name\}.*https:\/\/exemple\.fr\/fr/,
  )
  assert.match(pseudoText('Écrivez à aide@exemple.fr'), /aide@exemple\.fr/)
  assert.equal(pseudoText('/compte'), '/compte')
  assert.equal(pseudoText('12 €'), '12 €')
  assert.equal(pseudoText('Prix : '), '[Ṗŕīẋ : ~~] ')
  const tree = pseudoTexts({ sent: (email: string) => `Code envoyé à ${email}.`, value: 'sold' })
  assert.match(tree.sent('lea@exemple.fr'), /lea@exemple\.fr/)
  assert.equal(tree.value, 'sold')
  assert.equal(pseudoTexts(tree), pseudoTexts(tree))
})

void test('on only when asked, never in production; off, the texts are the very same object', () => {
  assert.equal(pseudoOn('development', '1'), true)
  assert.equal(pseudoOn('test', '1'), true)
  assert.equal(pseudoOn('production', '1'), false)
  assert.equal(pseudoOn('development', undefined), false)
  assert.equal(textes(messages, false), messages)
})

void test('a group of texts under a code key’s name is still texts, and « code » is a word', () => {
  const tree = pseudoTexts({
    code: { send: 'Recevoir mon code', code: 'Code' },
    href: { label: 'Mon compte' },
    value: 'sold',
  })
  assert.equal(hasPlainLetters(tree.code.send), false)
  assert.equal(hasPlainLetters(tree.code.code), false)
  assert.equal(hasPlainLetters(tree.href.label), false)
  assert.equal(tree.value, 'sold')
})
