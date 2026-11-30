import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalLabels, legalPageKeys, legalSlugs } from '../src/core/i18n/legal'
import { engramiLegalTexts, legalRichText, plainText } from '../src/site/legal-texts'
import { legalPlaceholders } from '../src/site/legal-placeholders'

void test('legal: terms of use, not terms of sale', () => {
  assert.equal(legalSlugs.fr.terms, 'conditions-d-utilisation')
  assert.equal(legalSlugs.en.terms, 'terms-of-use')
  assert.equal(legalLabels.fr.terms, 'Conditions d’utilisation')
  assert.equal(legalLabels.en.terms, 'Terms of use')
})

void test('legal: no bracketed placeholder ([…]) in the Engrami texts, and the facts the owner gave', () => {
  for (const locale of ['fr', 'en'] as const) {
    const all = legalPageKeys.map((key) =>
      plainText(legalRichText(engramiLegalTexts[locale][key].body)),
    )
    for (const text of all) assert.doesNotMatch(text, /\[[^\]]*\]/, text.slice(0, 80))
    const notice = all[0] ?? ''
    assert.match(notice, /Nayan Chauveau/)
    assert.match(notice, /bonjour@engrami\.app/)
    assert.match(notice, /Hostinger International Ltd/)
    assert.match(notice, /61 Lordou Vironos Street/)
    assert.match(all[2] ?? '', /bonjour@engrami\.app/)
    for (const key of legalPageKeys)
      assert.equal(engramiLegalTexts[locale][key].title.length > 3, true, `${locale} ${key}`)
  }
  assert.equal(engramiLegalTexts.fr.terms.title, 'Conditions d’utilisation')
})

void test('legal: plainText reads back what legalRichText wrote, headings included', () => {
  const body = ['Un', { h: 'Titre' }, 'Deux']
  assert.equal(plainText(legalRichText(body)), 'Un\nTitre\nDeux')
  // The placeholders as the seed wrote them read back as their paragraphs.
  assert.equal(
    plainText(legalRichText(legalPlaceholders.fr.terms.body)),
    legalPlaceholders.fr.terms.body.join('\n'),
  )
})
