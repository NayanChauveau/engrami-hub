import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cardLabel,
  CARD_LABEL_LENGTH,
  noteIndexOf,
  notetypesOf,
  searchableText,
  shownFields,
} from '../src/modules/decks/domain/note-index'
import { json } from '../src/modules/decks/adapters/payload/note-search-store'
import { present } from './support/present'

const deck = {
  notetypes: [
    { id: 'basic', name: 'Basic', fields: ['Front', 'Back'] },
    { id: 'text', name: 'Text', fields: ['Text', 'Extra'] },
  ],
  notes: [
    {
      guid: 'g1',
      notetype: 'basic',
      fields: { Back: 'Paris', Front: 'Capitale de la <b>France</b>' },
    },
    { guid: 'g2', notetype: 'text', fields: { Text: 'Être <i>ou</i> ne pas être', Extra: '' } },
    { notetype: 'basic', fields: { Front: 'no guid', Back: 'x' } },
    {
      guid: 'g4',
      notetype: 'basic',
      fields: { Front: '<table><tr><td>Un</td><td>Deux</td></tr></table>', Back: '' },
    },
  ],
}

void test('fields come in the notetype order, folded, and a note without guid is skipped', () => {
  const notes = noteIndexOf(deck)
  assert.deepEqual(
    notes.map((note) => note.guid),
    ['g1', 'g2', 'g4'],
  )
  assert.deepEqual(notes[0]?.fields, [
    { name: 'Front', text: 'capitale de la france', html: 'Capitale de la <b>France</b>' },
    { name: 'Back', text: 'paris', html: 'Paris' },
  ])
  assert.equal(present(present(notes[1]).fields[0]).text, 'etre ou ne pas etre')
  assert.equal(present(notes[1]).notetype, 'text')
})

void test('a rich field is searched by its text content', () => {
  const rich = noteIndexOf(deck)[2]
  assert.equal(present(present(rich).fields[0]).text, 'un deux')
  assert.equal(present(rich).label, 'Un Deux')
  assert.equal(
    searchableText('<div class="x">A&amp;B<style>p{}</style><script>1</script></div>'),
    'A&B',
  )
  assert.equal(searchableText('Pa<b>ris</b>\n\n  <br> ok'), 'Paris ok')
})

void test('the label is the first field visible text, not folded, cut to 80 characters', () => {
  assert.equal(noteIndexOf(deck)[0]?.label, 'Capitale de la France')
  assert.equal(noteIndexOf(deck)[1]?.label, 'Être ou ne pas être')
  const long = '𝒳'.repeat(100)
  const [note] = noteIndexOf({
    notetypes: [{ id: 'b', fields: ['F'] }],
    notes: [{ guid: 'g', notetype: 'b', fields: { F: long } }],
  })
  assert.equal(Array.from(note?.label ?? '').length, 80)
  assert.equal(note?.label, '𝒳'.repeat(80))
})

void test('an image token is shown in the label but not searched', () => {
  const [note] = noteIndexOf({
    notetypes: [{ id: 'b', fields: ['F'] }],
    notes: [{ guid: 'g', notetype: 'b', fields: { F: 'Carte <img src="map.png">' } }],
  })
  assert.equal(note?.label, 'Carte [image: map.png]')
  assert.equal(present(present(note).fields[0]).text, 'carte')
})

void test('anything but a deck.json yields no notes', () => {
  assert.deepEqual(noteIndexOf(null), [])
  assert.deepEqual(noteIndexOf({ notes: 'x' }), [])
})

void test('guids that differ only by control characters are one note: the first', () => {
  const notes = noteIndexOf({
    notetypes: [{ id: 'b', fields: ['F'] }],
    notes: [
      { guid: 'a\u0001b', notetype: 'b', fields: { F: 'first' } },
      { guid: 'a b', notetype: 'b', fields: { F: 'second' } },
      { guid: 'a\u0002b', notetype: 'b', fields: { F: 'third' } },
    ],
  })
  assert.equal(notes.length, 1)
  assert.equal(present(notes[0]).guid, 'a b')
  assert.equal(present(notes[0]).label, 'first')
})

void test('the notetypes used by the notes, as the preview reads them, in first-use order', () => {
  const full = {
    notetypes: [
      { id: 'unused', name: 'U', kind: 'standard', fields: ['A'], templates: [], css: '' },
      {
        id: 'basic',
        name: 'Basic',
        kind: 'standard',
        fields: ['Front', 'Back'],
        templates: [{ name: 'Card 1', front: '{{Front}}', back: '{{Back}}' }],
        css: '.card{}',
      },
      { id: 'broken', name: 'B' },
    ],
    notes: [
      { guid: '1', notetype: 'basic', fields: { Front: 'a', Back: 'b' } },
      { guid: '2', notetype: 'broken', fields: { F: 'a' } },
      { guid: '3', notetype: 'ghost', fields: { F: 'a' } },
    ],
  }
  const types = notetypesOf(full, noteIndexOf(full))
  assert.deepEqual(
    types.map((type) => type.id),
    ['basic'],
  )
  assert.equal(present(types[0]).css, '.card{}')
})

void test('the jsonb text drops NUL and turns a lone surrogate into U+FFFD', () => {
  assert.equal(
    json({ a: ['x\u0000y', 'bad\ud800end', 'ok 𝒳'] }),
    '{"a":["xy","bad\ufffdend","ok 𝒳"]}',
  )
  assert.ok(!json('\ud800').includes('\\ud800'))
})

void test('guids equal once cleaned (a lone surrogate and U+FFFD) are one note: the first', () => {
  const notes = noteIndexOf({
    notetypes: [{ id: 'b', fields: ['F'] }],
    notes: [
      { guid: 'g\ud800', notetype: 'b', fields: { F: 'first' } },
      { guid: 'g\ufffd', notetype: 'b', fields: { F: 'second' } },
    ],
  })
  assert.equal(notes.length, 1)
  assert.equal(present(notes[0]).guid, 'g\ufffd')
  assert.equal(present(notes[0]).label, 'first')
})

const card = (front: string, back: string) => ({ templates: [{ name: 'Carte', front, back }] })

void test('shownFields: the fields a template writes, in order, without sections, specials or hidden filters', () => {
  assert.deepEqual(
    shownFields(
      '{{#Image}}{{Image}}{{/Image}}{{^Hint}}x{{/Hint}} {{ text:Question }} {{FrontSide}} {{Tags}} {{type:Answer}} {{hint:Hint}} {{cloze:Text}}',
    ),
    [
      { name: 'Image', cloze: false },
      { name: 'Question', cloze: false },
      { name: 'Text', cloze: true },
    ],
  )
})

void test('cardLabel: the first field the front shows with text, and the first the back adds', () => {
  const geography = card(
    '<div class="eyebrow">GÉOGRAPHIE</div><h1>{{Question}}</h1><div class="map">{{MapFront}}</div>',
    '{{FrontSide}}<div class="map">{{MapBack}}</div><h2>{{Answer}}</h2><p>{{Explanation}}</p>',
  )
  const svg = '<svg viewBox="0 0 9 9"><use href="geo.svg#loire"></use></svg>'
  assert.deepEqual(
    cardLabel(geography, [
      ['NoteId', 'fr-geo-hydrographie-identification-loire'],
      ['Question', 'Quel cours d’eau est <b>surligné</b> sur la carte ?'],
      ['MapFront', svg],
      ['Answer', 'Loire'],
      ['MapBack', svg],
      ['Explanation', 'Le plus long fleuve de France.'],
    ]),
    { question: 'Quel cours d’eau est surligné sur la carte ?', answer: 'Loire' },
  )
  // An empty field on the front is passed over; an image alone is no text.
  assert.deepEqual(
    cardLabel(card('{{Picture}}{{Front}}', '{{Back}}'), [
      ['Picture', '<img src="a.png">'],
      ['Front', 'Capitale ?'],
      ['Back', ''],
    ]),
    { question: 'Capitale ?', answer: '' },
  )
})

void test('cardLabel: a cloze reads as its first card, the lowest number blanked', () => {
  assert.deepEqual(
    cardLabel(card('{{cloze:Text}}', '{{cloze:Text}}<br>{{Extra}}'), [
      ['Text', '{{c2::Paris}} est la capitale de la {{c1::France::pays}}, {{c1::en Europe}}'],
      ['Extra', 'Depuis 987'],
    ]),
    { question: 'Paris est la capitale de la [pays], […]', answer: 'Depuis 987' },
  )
})

void test('cardLabel: the first field without a template, cut with an ellipsis when long', () => {
  assert.deepEqual(cardLabel(undefined, [['Front', 'Capitale de la <i>France</i>']]), {
    question: 'Capitale de la France',
    answer: '',
  })
  assert.deepEqual(cardLabel(card('{{Front}}', ''), []), { question: '', answer: '' })
  const { question } = cardLabel(card('{{Front}}', ''), [['Front', 'é'.repeat(200)]])
  assert.equal(Array.from(question).length, CARD_LABEL_LENGTH)
  assert.ok(question.endsWith('…'))
})

void test('cardLabel: the answer, not the map credit the back shows first', () => {
  // As the geography deck: one question for many departments, the map (with its credit) before
  // the answer on the back.
  const departments = card(
    '<h1>{{Question}}</h1><div class="map">{{MapFront}}</div>',
    '{{FrontSide}}<div class="map">{{MapBack}}</div><h2>{{Answer}}</h2><details>{{Sources}}</details>',
  )
  const map = (credit: string) =>
    `<svg viewBox="0 0 9 9"><use href="geo.svg#dep"></use><text>${credit}</text></svg>`
  const note = (answer: string, credit: string) =>
    cardLabel(departments, [
      ['NoteId', `fr-geo-departement-${answer}`],
      ['Question', 'Quel est le nom du département surligné ?'],
      ['MapFront', map(credit)],
      ['MapBack', map(credit)],
      ['Answer', answer],
      ['Sources', 'Source : INSEE'],
    ])
  assert.deepEqual(note('Paris', 'Cartographie : Etalab / IGN · 2025 · ODbL 1.0'), {
    question: 'Quel est le nom du département surligné ?',
    answer: 'Paris',
  })
  assert.deepEqual(note('Hauts-de-Seine', '© OpenStreetMap contributors · ODbL 1.0'), {
    question: 'Quel est le nom du département surligné ?',
    answer: 'Hauts-de-Seine',
  })
  // Without a field named like an answer, the back's first field that is not a credit; only
  // credits: no answer at all rather than one.
  const back = (fields: [string, string][]) =>
    cardLabel(card('{{Recto}}', '{{Carte}}{{Crédits}}{{Lieu}}'), [['Recto', 'Où ?'], ...fields])
  assert.equal(
    back([
      ['Carte', 'Cartographie : IGN'],
      ['Crédits', 'Wikimedia'],
      ['Lieu', 'Lyon'],
    ]).answer,
    'Lyon',
  )
  assert.equal(
    back([
      ['Carte', '© OpenStreetMap'],
      ['Crédits', 'Wikimedia'],
    ]).answer,
    '',
  )
  // The answer field is matched without case, even when the back shows it after another field.
  assert.equal(
    cardLabel(card('{{Recto}}', '{{Extra}}{{VERSO}}'), [
      ['Recto', 'Capitale ?'],
      ['Extra', 'Indice'],
      ['VERSO', 'Paris'],
    ]).answer,
    'Paris',
  )
})
