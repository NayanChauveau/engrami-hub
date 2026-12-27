import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react/pure'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { DeckReportForm } from '../src/modules/decks/ui/DeckReportForm'
import type { DeckReportFormInput } from '../src/modules/decks/ui/deck-report-forms'
import type { DeckReportResult } from '../src/modules/decks/ui/results'

// « Signaler ce deck »: the copyright fields, the checks before any request, the confirmation, and
// the server's refusals under their field or as a whole.

afterEach(cleanup)
const t = catalogueMessages.fr.deckReport

function mount(answer: DeckReportResult | Error = { ok: true }) {
  const calls: [number, DeckReportFormInput][] = []
  render(
    <DeckReportForm
      locale="fr"
      deck={42}
      report={async (deck, input) => {
        calls.push([deck, input])
        if (answer instanceof Error) throw answer
        return answer
      }}
    />,
  )
  return calls
}
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.submit }))
  })
}
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

void test('copyright asks for the work and an address; nothing leaves before they are given', async () => {
  const calls = mount()
  assert.ok(screen.getByText(t.open))
  assert.ok(screen.getByLabelText(t.work))
  assert.ok(screen.getByLabelText(t.contact))
  await submit()
  assert.equal(calls.length, 0)
  assert.ok(screen.getByText(t.errors.work_required))
  assert.equal(document.activeElement, screen.getByLabelText(t.work))
  type(t.work, 'Netter, planches 12 à 40')
  await submit()
  assert.ok(screen.getByText(t.errors.contact_required))
  type(t.contact, 'droits@editeur.example')
  await submit()
  assert.deepEqual(calls, [
    [
      42,
      {
        reason: 'copyright',
        work: 'Netter, planches 12 à 40',
        details: '',
        contact: 'droits@editeur.example',
      },
    ],
  ])
  const status = screen.getByRole('status')
  assert.equal(status.textContent, t.sent)
  assert.equal(document.activeElement, status)
})

void test('the other reasons: no work field, an optional address, details required for « other »', async () => {
  const calls = mount()
  type(t.reason, 'other')
  assert.equal(screen.queryByLabelText(t.work), null)
  assert.ok(screen.getByLabelText(t.contactOptional))
  await submit()
  assert.ok(screen.getByText(t.errors.details_required))
  type(t.details, 'Une carte insulte quelqu’un.')
  await submit()
  assert.equal(calls.length, 1)
})

void test('a refusal of the server: under its field, or as a whole', async () => {
  mount({ ok: false, error: 'invalid_contact' })
  type(t.reason, 'illegal')
  type(t.contactOptional, 'a@b.fr')
  await submit()
  assert.ok(screen.getByText(t.errors.invalid_contact))
  cleanup()

  mount({ ok: false, error: 'rate_limited' })
  type(t.reason, 'illegal')
  await submit()
  assert.ok(screen.getByText(t.errors.rate_limited))
  cleanup()

  mount({ ok: false, error: 'too_long' })
  type(t.reason, 'illegal')
  await submit()
  assert.ok(screen.getByText(t.errors.too_long))
  cleanup()

  mount(new Error('network'))
  type(t.reason, 'illegal')
  await submit()
  assert.ok(screen.getByText(t.errors.other))
})
