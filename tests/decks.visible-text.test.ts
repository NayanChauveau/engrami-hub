import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_FIELD_TEXT, proposeHtml, visibleText } from '../src/modules/decks/domain/visible-text'

function textOf(html: string): string {
  const field = visibleText(html)
  assert.ok(field.kind !== 'rich')
  return field.text
}

void test('line breaks, divs, entities and blank-line collapsing', () => {
  assert.deepEqual(visibleText('Paris<br>France'), {
    kind: 'plain',
    text: 'Paris\nFrance',
    media: [],
  })
  assert.equal(textOf('<div>a</div><div>b</div>'), 'a\nb')
  assert.equal(textOf('<p>a</p><p>b</p>'), 'a\nb')
  assert.equal(textOf('a&nbsp;&amp;&nbsp;b'), 'a & b')
  assert.equal(textOf('a<br><br><br><br>b'), 'a\n\nb')
  assert.equal(visibleText('<div>a</div>').kind, 'plain')
})

void test('inline formatting is dropped and marks the field formatted', () => {
  assert.deepEqual(visibleText('<b>Paris</b> est la capitale'), {
    kind: 'formatted',
    text: 'Paris est la capitale',
    media: [],
  })
  for (const tag of ['strong', 'i', 'em', 'u', 's', 'sup', 'sub', 'span', 'font', 'a']) {
    assert.equal(visibleText(`<${tag}>x</${tag}>`).kind, 'formatted', tag)
  }
})

void test('images become tokens; sounds, cloze and MathJax stay as typed', () => {
  assert.deepEqual(visibleText('<img src="carte.png"> Lyon'), {
    kind: 'plain',
    text: '[image: carte.png] Lyon',
    media: ['carte.png'],
  })
  for (const text of ['[sound:a.mp3]', '{{c1::Paris::capitale}}', '\\(x^2\\)']) {
    assert.deepEqual(visibleText(text), { kind: 'plain', text, media: [] })
  }
})

void test('anything else is rich; malformed input does not throw', () => {
  for (const html of [
    '<ul><li>a</li></ul>',
    '<table><tr><td>a</td></tr></table>',
    '<ruby>a<rt>b</rt></ruby>',
    '<h2>a</h2>',
    '<pre>a</pre>',
    '<script>1</script>',
    '<!-- c -->',
    'a'.repeat(MAX_FIELD_TEXT + 1),
  ]) {
    assert.deepEqual(visibleText(html), { kind: 'rich' }, html.slice(0, 30))
  }
  assert.equal(visibleText('a'.repeat(MAX_FIELD_TEXT)).kind, 'plain')
  assert.equal(visibleText('<b>a').kind, 'formatted')
  assert.equal(textOf('a < b'), 'a < b')
})

void test('plain field: rebuilt from the text', () => {
  assert.deepEqual(proposeHtml('Paris<br>France', 'Paris\nFrance!'), {
    ok: true,
    html: 'Paris<br>France!',
  })
  assert.deepEqual(proposeHtml('a', 'a < b & c'), { ok: true, html: 'a &lt; b &amp; c' })
  assert.deepEqual(proposeHtml('<img src="carte.png"> Lyon', '[image: carte.png] Lyon!'), {
    ok: true,
    html: '<img src="carte.png"> Lyon!',
  })
  assert.deepEqual(
    proposeHtml('<img src="carte.png" class="x"> Lyon', '[image: carte.png] Lille'),
    {
      ok: true,
      html: '<img src="carte.png" class="x"> Lille',
    },
  )
  assert.deepEqual(proposeHtml('<img src="carte.png"> Lyon', '[image: autre.png]'), {
    ok: false,
    error: 'unknown_media',
  })
})

void test('the same image twice: each token maps to its own tag, in order', () => {
  const original = '<img src="a.png" id="1"> <img src="a.png" id="2">'
  assert.deepEqual(proposeHtml(original, '[image: a.png] x [image: a.png]'), {
    ok: true,
    html: '<img src="a.png" id="1"> x <img src="a.png" id="2">',
  })
  assert.deepEqual(proposeHtml(original, '[image: a.png] [image: a.png] [image: a.png]'), {
    ok: false,
    error: 'unknown_media',
  })
})

void test('formatted field: edits inside one text node keep the rest byte for byte', () => {
  assert.deepEqual(proposeHtml('<b>Paris</b> est la capitale', 'Paris est la capitole'), {
    ok: true,
    html: '<b>Paris</b> est la capitole',
  })
  assert.deepEqual(proposeHtml('<b>Paris</b> est la capitale', 'Lyon la capitale'), {
    ok: true,
    html: null,
  })
  assert.deepEqual(proposeHtml('<b class="x">a&nbsp;b</b> c', 'a b d'), {
    ok: true,
    html: '<b class="x">a&nbsp;b</b> d',
  })
  assert.deepEqual(proposeHtml('<b>a</b> c', 'a < c'), { ok: true, html: '<b>a</b> &lt; c' })
})

void test('formatted field: an insertion at a node boundary belongs to the node on its left', () => {
  assert.deepEqual(proposeHtml('<b>Paris</b> est', 'Paris! est'), {
    ok: true,
    html: '<b>Paris!</b> est',
  })
  assert.deepEqual(proposeHtml('<b>Paris</b> est', 'Oh Paris est'), {
    ok: true,
    html: '<b>Oh Paris</b> est',
  })
  assert.deepEqual(proposeHtml('<b>Paris</b> est', 'Paris est!'), {
    ok: true,
    html: '<b>Paris</b> est!',
  })
})

void test('formatted field: a change touching a break or an image is left to the author', () => {
  assert.deepEqual(proposeHtml('<b>a</b><br>b', 'a\nc'), { ok: true, html: '<b>a</b><br>c' })
  assert.deepEqual(proposeHtml('<b>a</b><br>b', 'a\n\nb'), { ok: true, html: null })
  assert.deepEqual(proposeHtml('<b>a</b> <img src="x.png">', 'a [image: y.png]'), {
    ok: false,
    error: 'unknown_media',
  })
})

void test('refusals: unchanged, empty, too long', () => {
  for (const html of ['Paris<br>France', '<b>Paris</b> est', '<img src="a.png"> x']) {
    const field = visibleText(html)
    assert.ok(field.kind !== 'rich')
    assert.deepEqual(proposeHtml(html, field.text), { ok: false, error: 'unchanged' })
  }
  assert.deepEqual(proposeHtml('a', '  \n '), { ok: false, error: 'empty' })
  assert.deepEqual(proposeHtml('a', 'a'.repeat(MAX_FIELD_TEXT + 1)), {
    ok: false,
    error: 'too_long',
  })
})

void test('a rich original proposes no HTML', () => {
  assert.deepEqual(proposeHtml('<ul><li>a</li></ul>', 'b'), { ok: true, html: null })
})

void test('div-built fields keep their divs; adding a line is left to the author', () => {
  assert.deepEqual(proposeHtml('<div>a</div><div>b</div>', 'a\nc'), {
    ok: true,
    html: '<div>a</div><div>c</div>',
  })
  assert.deepEqual(proposeHtml('<div>a</div><div>b</div>', 'a\nb\nc'), { ok: true, html: null })
})

void test('a plain edit keeps the entities of the untouched part', () => {
  assert.deepEqual(proposeHtml('a&nbsp;b<br>c', 'a b\nd'), { ok: true, html: 'a&nbsp;b<br>d' })
  assert.deepEqual(proposeHtml('a&nbsp;b<br>c', 'a b\nc\nd'), { ok: true, html: 'a b<br>c<br>d' })
})

void test('whitespace collapses as the browser renders it, the source stays exact', () => {
  assert.equal(textOf('a\nb  c'), 'a b c')
  assert.equal(textOf('a\r\nb'), 'a b')
  assert.equal(textOf('a<br>\n b'), 'a\n b')
  assert.deepEqual(proposeHtml('a\nb  c', 'a b d'), { ok: true, html: 'a\nb  d' })
  assert.deepEqual(proposeHtml('a\r\nb  c', 'a b d'), { ok: true, html: 'a\r\nb  d' })
})
