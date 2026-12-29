import assert from 'node:assert/strict'
import test from 'node:test'

import {
  checkSuggestion,
  fence,
  renderIssue,
  SUGGESTION_LABEL,
  type IssueFacts,
} from '../src/modules/decks/domain/card-suggestion'

const base: IssueFacts = {
  deckName: 'Capitales',
  deckUrl: 'https://exemple.test/fr/decks/demo-deck',
  edition: 'ED12',
  version: '3',
  guid: 'abc123',
  notetype: 'Basic',
  field: 'Verso',
  question: 'Capitale de la France ?',
  stored: 'Paris<br>France',
  currentText: 'Paris\nFrance',
  proposedText: 'Paris\nFrance entière',
  proposedHtml: 'Paris<br>France entière',
  described: null,
  why: null,
  name: null,
  reportUrl: 'https://exemple.test/fr/suggestions/signaler/7?t=tok',
  site: 'exemple.test',
  locale: 'fr',
}

const order = (body: string, parts: string[]) => {
  let at = -1
  for (const part of parts) {
    const next = body.indexOf(part, at + 1)
    assert.ok(next > at, `missing or out of order: ${part}`)
    at = next
  }
}

void test('fence is one backtick longer than the longest run, at least three', () => {
  assert.ok(fence('a ``` b').startsWith('````\n'))
  assert.equal(fence('x', 'diff'), '```diff\nx\n```')
  assert.ok(fence('`````').startsWith('``````\n'))
  assert.equal(SUGGESTION_LABEL, 'engrami-suggestion')
})

void test("title: prefix, field and the card's question, cut at 80 characters with an ellipsis", () => {
  const fr = renderIssue({ ...base, question: 'x'.repeat(100) })
  assert.equal(fr.title, `Correction suggérée · Verso · ${'x'.repeat(79)}…`)
  const whole = renderIssue({ ...base, question: 'x'.repeat(80) })
  assert.equal(whole.title, `Correction suggérée · Verso · ${'x'.repeat(80)}`)
  const en = renderIssue({ ...base, locale: 'en' })
  assert.equal(en.title, 'Suggested fix · Verso · Capitale de la France ?')
  const lines = renderIssue({ ...base, question: 'a\nb' })
  assert.equal(lines.title, 'Correction suggérée · Verso · a b')
})

void test('title does not break a surrogate pair', () => {
  const { title } = renderIssue({ ...base, question: `${'a'.repeat(78)}😀😀😀` })
  assert.equal(title, `Correction suggérée · Verso · ${'a'.repeat(78)}😀…`)
})

void test('body of a text field lists the sections in order with a changed-lines diff', () => {
  const { body } = renderIssue(base)
  order(body, ['Valeur stockée', 'Texte actuel', 'Texte proposé', '```diff', 'HTML proposé'])
  assert.ok(body.includes('```diff\n-France\n+France entière\n```'))
  assert.ok(body.includes('Paris<br>France entière'))
  assert.ok(!body.includes('Correction décrite'))
})

void test('diff keeps only the changed middle lines', () => {
  const { body } = renderIssue({ ...base, currentText: 'a\nb\nc\nd', proposedText: 'a\nB\nC2\nd' })
  assert.ok(body.includes('```diff\n-b\n-c\n+B\n+C2\n```'))
})

void test('without a proposed HTML the manual line stands in', () => {
  const { body } = renderIssue({ ...base, proposedHtml: null })
  assert.ok(
    body.includes(
      'À reporter à la main : la mise en forme de ce champ ne permet pas de proposer le HTML',
    ),
  )
  assert.ok(!body.includes('HTML proposé'))
})

void test('rich field: stored value and described fix, no proposed text', () => {
  const { body } = renderIssue({
    ...base,
    currentText: null,
    proposedText: null,
    proposedHtml: null,
    described: 'La réponse est fausse',
  })
  order(body, ['Valeur stockée', 'Correction décrite', 'La réponse est fausse'])
  assert.ok(!body.includes('Texte proposé'))
  assert.ok(!body.includes('À reporter à la main'))
})

void test('who line: anonymous, or the name in inline code with backticks stripped', () => {
  assert.ok(renderIssue(base).body.includes("Suggestion d'un apprenant sur exemple.test"))
  const { body } = renderIssue({ ...base, name: 'Ana `@bob`' })
  assert.ok(body.includes('Suggestion de `Ana @bob`, apprenant sur exemple.test'))
  const en = renderIssue({ ...base, name: 'Ana', locale: 'en' }).body
  assert.ok(en.includes('Suggestion from `Ana`, a learner on exemple.test'))
  assert.ok(
    renderIssue({ ...base, locale: 'en' }).body.includes(
      'Suggestion from a learner on exemple.test',
    ),
  )
})

void test('learner text only ever appears inside fences', () => {
  const evil = '@octocat ![x](https://e.x/i.png) <img src=x>'
  const { body } = renderIssue({
    ...base,
    currentText: 'a',
    proposedText: evil,
    proposedHtml: evil,
    why: `${evil} \`\`\` end`,
  })
  const lines = body.split('\n')
  let open: string | null = null
  const outside: string[] = []
  for (const line of lines) {
    const m = /^(`{3,})/.exec(line)
    if (open === null && m) open = m[1] ?? null
    else if (open !== null && line === open) open = null
    else if (open === null) outside.push(line)
  }
  assert.equal(open, null)
  assert.ok(body.includes('@octocat'))
  assert.ok(!outside.join('\n').includes('@octocat'))
  assert.ok(!outside.join('\n').includes('![x]'))
})

void test('footer carries the report link; English texts', () => {
  const fr = renderIssue(base).body
  assert.ok(fr.includes(base.reportUrl) && fr.includes('Signaler un abus'))
  const en = renderIssue({ ...base, locale: 'en', why: 'typo' }).body
  order(en, [
    'Stored value',
    'Current text',
    'Proposed text',
    'Proposed HTML',
    'Why',
    'Report abuse',
  ])
  assert.ok(en.includes(base.reportUrl))
  const manual = renderIssue({ ...base, locale: 'en', proposedHtml: null }).body
  assert.ok(
    manual.includes("Apply by hand: this field's formatting does not allow proposing the HTML"),
  )
  const rich = renderIssue({
    ...base,
    locale: 'en',
    currentText: null,
    proposedText: null,
    proposedHtml: null,
    described: 'x',
  }).body
  assert.ok(rich.includes('Described fix'))
})

void test('why block only when given', () => {
  assert.ok(!renderIssue(base).body.includes('Pourquoi'))
  assert.ok(renderIssue({ ...base, why: 'faute' }).body.includes('Pourquoi'))
})

const input = { edition: 'ED12', guid: 'g', field: 'Verso', locale: 'fr' as const }

void test('checkSuggestion: text field', () => {
  const field = { kind: 'plain', text: 'Paris', media: [] } as const
  assert.deepEqual(checkSuggestion({ ...input, text: 'Lyon' }, field, 'Paris'), {
    ok: true,
    proposal: 'Lyon',
    name: null,
    why: null,
  })
  assert.deepEqual(checkSuggestion({ ...input, text: 'Paris' }, field, 'Paris'), {
    ok: false,
    error: 'unchanged',
  })
  assert.deepEqual(checkSuggestion({ ...input, text: '  ' }, field, 'Paris'), {
    ok: false,
    error: 'empty',
  })
  assert.deepEqual(checkSuggestion({ ...input, text: 'x'.repeat(10_001) }, field, 'Paris'), {
    ok: false,
    error: 'too_long',
  })
  assert.deepEqual(checkSuggestion({ ...input, text: '[image: z.png]' }, field, 'Paris'), {
    ok: false,
    error: 'unknown_media',
  })
  assert.deepEqual(checkSuggestion({ ...input, described: 'x' }, field, 'Paris'), {
    ok: false,
    error: 'invalid',
  })
  assert.deepEqual(checkSuggestion({ ...input }, field, 'Paris'), { ok: false, error: 'invalid' })
})

void test('checkSuggestion: rich field', () => {
  const rich = { kind: 'rich' } as const
  const stored = '<table></table>'
  assert.deepEqual(checkSuggestion({ ...input, described: 'Corriger' }, rich, stored), {
    ok: true,
    proposal: null,
    name: null,
    why: null,
  })
  assert.deepEqual(checkSuggestion({ ...input, text: 'x' }, rich, stored), {
    ok: false,
    error: 'invalid',
  })
  assert.deepEqual(checkSuggestion({ ...input, described: 'x'.repeat(2001) }, rich, stored), {
    ok: false,
    error: 'too_long',
  })
  assert.deepEqual(checkSuggestion({ ...input, described: ' ' }, rich, stored), {
    ok: false,
    error: 'empty',
  })
  assert.deepEqual(
    checkSuggestion({ ...input, described: 'ok', why: 'x'.repeat(1001) }, rich, stored),
    { ok: false, error: 'too_long' },
  )
})

void test('checkSuggestion: name is at most 60 characters; name and why come back trimmed', () => {
  const field = { kind: 'plain', text: 'Paris', media: [] } as const
  assert.deepEqual(
    checkSuggestion({ ...input, text: 'Lyon', name: 'x'.repeat(61) }, field, 'Paris'),
    {
      ok: false,
      error: 'too_long',
    },
  )
  assert.deepEqual(
    checkSuggestion({ ...input, text: 'Lyon', name: '  Ana ', why: ' ' }, field, 'Paris'),
    { ok: true, proposal: 'Lyon', name: 'Ana', why: null },
  )
  assert.ok(
    renderIssue({ ...base, name: null }).body.includes(
      "Suggestion d'un apprenant sur exemple.test",
    ),
  )
})

void test('a huge stored value is cut so the body stays under 60,000 characters', () => {
  for (const locale of ['fr', 'en'] as const) {
    const { body } = renderIssue({ ...base, locale, stored: 'é😀'.repeat(35_000) })
    assert.ok(body.length <= 60_000, String(body.length))
    assert.ok(body.includes('France entière'))
    assert.ok(body.includes(base.reportUrl))
    assert.ok(body.includes(locale === 'fr' ? '… (tronqué)' : '… (truncated)'))
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(body))
  }
})

void test('with every block at 100,000 characters the body still fits and keeps the report link', () => {
  const big = (c: string) => c.repeat(50_000)
  for (const locale of ['fr', 'en'] as const) {
    for (const described of [null, big('é😀')]) {
      const { body } = renderIssue({
        ...base,
        locale,
        stored: big('😀é'),
        currentText: described === null ? big('a😀') : null,
        proposedText: described === null ? big('b😀') : null,
        proposedHtml: described === null ? big('c😀') : null,
        described,
        why: big('😀w'),
        name: 'Ana',
      })
      assert.ok(body.length <= 60_000, String(body.length))
      assert.ok(body.includes(base.reportUrl))
      assert.ok(body.includes(locale === 'fr' ? 'Suggestion de `Ana`' : 'Suggestion from `Ana`'))
      assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(body))
      assert.ok(!/(?<![\ud800-\udbff])[\udc00-\udfff]/.test(body))
    }
  }
})
