import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  deckReportFields,
  reportRetention,
  REPORT_CONTACT_DAYS,
  SETTLED_REPORT_DAYS,
} from '../src/modules/decks/domain/deck-report'
import {
  deckReportsUseCases,
  type DeckReportsStore,
  type QueuedDeckReport,
} from '../src/modules/decks/application/deck-reports'
import type { DeckStatus } from '../src/modules/decks/domain/status'
import { payloadDeckReportsStore } from '../src/modules/decks/adapters/payload/deck-reports-store'
import { deckReportSchema } from '../src/modules/decks/ui/deck-report-forms'
import {
  deckReportEmail,
  deckReportNotifier,
} from '../src/modules/decks/adapters/email/deck-report-notice'

const NOW = new Date('2026-12-29T10:00:00Z')
const DECK = 7
const copyright = {
  reason: 'copyright',
  work: '  Netter, Atlas d’anatomie humaine, 7e éd., planches 12 à 40 ',
  details: 'Les images des cartes sont scannées du livre.',
  contact: ' droits@editeur.example ',
}

void test('a deck report: a known reason, and for copyright the work and a contact', () => {
  assert.deepEqual(deckReportFields(copyright), {
    ok: true,
    value: {
      reason: 'copyright',
      work: 'Netter, Atlas d’anatomie humaine, 7e éd., planches 12 à 40',
      details: 'Les images des cartes sont scannées du livre.',
      contact: 'droits@editeur.example',
    },
  })
  const refused = (input: Partial<typeof copyright>) => deckReportFields({ ...copyright, ...input })
  assert.deepEqual(refused({ reason: 'spam' }), { ok: false, error: 'invalid_reason' })
  assert.deepEqual(refused({ work: ' \n ' }), { ok: false, error: 'work_required' })
  assert.deepEqual(refused({ contact: '' }), { ok: false, error: 'contact_required' })
  assert.deepEqual(refused({ contact: 'pas une adresse' }), { ok: false, error: 'invalid_contact' })
  assert.deepEqual(refused({ work: 'x'.repeat(301) }), { ok: false, error: 'too_long' })
  assert.deepEqual(refused({ details: 'x'.repeat(2001) }), { ok: false, error: 'too_long' })
  assert.deepEqual(refused({ contact: `${'x'.repeat(250)}@a.fr` }), {
    ok: false,
    error: 'too_long',
  })
})

void test('the other reasons: no work kept, an optional contact, details required for « other »', () => {
  assert.deepEqual(
    deckReportFields({ reason: 'illegal', work: 'ignored', details: '', contact: '' }),
    { ok: true, value: { reason: 'illegal', work: '', details: '', contact: null } },
  )
  assert.deepEqual(
    deckReportFields({ reason: 'personal_data', work: null, details: 'Un nom', contact: 7 }),
    { ok: true, value: { reason: 'personal_data', work: '', details: 'Un nom', contact: null } },
  )
  assert.deepEqual(deckReportFields({ reason: 'other', work: '', details: ' ', contact: '' }), {
    ok: false,
    error: 'details_required',
  })
  assert.deepEqual(
    deckReportFields({ reason: 'illegal', work: '', details: 'x', contact: 'a@b' }),
    { ok: false, error: 'invalid_contact' },
  )
})

void test('retention: contacts after 180 days at the latest, settled reports a year after', () => {
  assert.equal(REPORT_CONTACT_DAYS, 180)
  assert.equal(SETTLED_REPORT_DAYS, 365)
  assert.deepEqual(reportRetention(NOW), {
    contactsBefore: new Date('2026-07-02T10:00:00Z'),
    settledBefore: new Date('2025-12-29T10:00:00Z'),
  })
})

/** The reports store and the decks in memory. */
function fixture() {
  const reports: QueuedDeckReport[] = []
  const statuses = new Map<number, DeckStatus>([[DECK, 'approved']])
  const hidden: { deck: number; reason: string }[] = []
  const notified: unknown[] = []
  const allowed = { left: Infinity }
  const keys: string[] = []
  let nextId = 1
  let now = NOW
  const store: DeckReportsStore = {
    async add({ deck, reason, work, details, contact, at }) {
      const id = nextId++
      reports.push({
        id,
        deck,
        path: { handle: 'alice', deckId: `deck-${deck}` },
        reason,
        work,
        details,
        contact,
        createdAt: at,
        settledAt: null,
        outcome: null,
      })
      return id
    },
    byId: async (id) => reports.find((r) => r.id === id) ?? null,
    open: async () =>
      reports
        .filter((r) => r.settledAt === null)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    async settle(id, outcome, at) {
      const found = reports.find((r) => r.id === id && r.settledAt === null)
      if (!found) return false
      Object.assign(found, { outcome, settledAt: at, contact: null })
      return true
    },
    async settleDeck(deck, outcome, at) {
      const open = reports.filter((r) => r.deck === deck && r.settledAt === null)
      for (const r of open) Object.assign(r, { outcome, settledAt: at, contact: null })
      return open.length
    },
    async purge({ contactsBefore, settledBefore }) {
      let contacts = 0
      for (const r of reports)
        if (r.contact !== null && r.createdAt < contactsBefore) {
          r.contact = null
          contacts++
        }
      const before = reports.length
      for (let i = reports.length - 1; i >= 0; i--) {
        const r = reports[i]
        if (r?.settledAt && r.settledAt < settledBefore) reports.splice(i, 1)
      }
      return { contacts, reports: before - reports.length }
    },
  }
  const useCases = deckReportsUseCases({
    store,
    decks: {
      status: async (deck) => statuses.get(deck) ?? null,
      async hide(deck, reason) {
        statuses.set(deck, 'hidden')
        hidden.push({ deck, reason })
      },
    },
    allow: (key) => {
      keys.push(key)
      return allowed.left-- > 0
    },
    now: () => now,
    notify: async (report) => {
      notified.push(report)
    },
  })
  return {
    useCases,
    reports,
    statuses,
    hidden,
    notified,
    allowed,
    keys,
    later: (days: number) => {
      now = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
    },
  }
}

void test('anyone reports a published deck: stored, counted against their key, the editor told', async () => {
  const f = fixture()
  assert.deepEqual(await f.useCases.report('203.0.113.9', DECK, copyright), { ok: true })
  assert.deepEqual(f.keys, ['203.0.113.9'])
  assert.equal(f.reports.length, 1)
  assert.deepEqual(
    f.reports.map((r) => [r.contact, r.createdAt]),
    [['droits@editeur.example', NOW]],
  )
  // The editor's e-mail names the deck and the reason, never the reporter's contact or details.
  assert.deepEqual(f.notified, [
    { id: 1, deck: DECK, reason: 'copyright', work: copyright.work.trim() },
  ])
})

void test('a report is refused: an unknown, pending or hidden deck, bad fields, over the limit', async () => {
  const f = fixture()
  assert.deepEqual(await f.useCases.report('k', 99, copyright), { ok: false, error: 'not_found' })
  f.statuses.set(DECK, 'pending')
  assert.deepEqual(await f.useCases.report('k', DECK, copyright), { ok: false, error: 'not_found' })
  f.statuses.set(DECK, 'hidden')
  assert.deepEqual(await f.useCases.report('k', DECK, copyright), { ok: false, error: 'not_found' })
  f.statuses.set(DECK, 'approved')
  assert.deepEqual(await f.useCases.report('k', DECK, { ...copyright, contact: '' }), {
    ok: false,
    error: 'contact_required',
  })
  // Checked fields never spend the limit; the limit is checked before anything is written.
  assert.deepEqual(f.keys, [])
  f.allowed.left = 0
  assert.deepEqual(await f.useCases.report('k', DECK, copyright), {
    ok: false,
    error: 'rate_limited',
  })
  assert.equal(f.reports.length, 0)
  assert.equal(f.notified.length, 0)
})

void test('the editor hides the deck from a report: the reason goes to the deck, every open report of it is settled and loses its contact', async () => {
  const f = fixture()
  await f.useCases.report('a', DECK, copyright)
  await f.useCases.report('b', DECK, {
    reason: 'illegal',
    work: '',
    details: '',
    contact: 'x@y.fr',
  })
  assert.deepEqual(await f.useCases.hide(1, '  '), { ok: false, error: 'reason_required' })
  assert.deepEqual(await f.useCases.hide(1, 'x'.repeat(1001)), { ok: false, error: 'too_long' })
  assert.deepEqual(await f.useCases.hide(99, 'Droit d’auteur'), { ok: false, error: 'not_found' })
  assert.deepEqual(
    await f.useCases.hide(1, ' Images d’un manuel protégé, sans autorisation de l’éditeur. '),
    { ok: true },
  )
  assert.deepEqual(f.hidden, [
    { deck: DECK, reason: 'Images d’un manuel protégé, sans autorisation de l’éditeur.' },
  ])
  assert.deepEqual(
    f.reports.map((r) => [r.outcome, r.settledAt, r.contact]),
    [
      ['hidden', NOW, null],
      ['hidden', NOW, null],
    ],
  )
  assert.deepEqual(await f.useCases.queue(), [])
  // A settled report cannot be acted on again.
  assert.deepEqual(await f.useCases.hide(1, 'encore'), { ok: false, error: 'not_found' })
  assert.deepEqual(await f.useCases.dismiss(2), { ok: false, error: 'not_found' })
})

void test('a deck already hidden: hiding from its report only settles the reports', async () => {
  const f = fixture()
  await f.useCases.report('a', DECK, copyright)
  f.statuses.set(DECK, 'hidden')
  assert.deepEqual(await f.useCases.hide(1, 'Droit d’auteur'), { ok: true })
  assert.deepEqual(f.hidden, [])
  assert.equal(f.reports[0]?.outcome, 'hidden')
})

void test('dismissing settles that report alone, its contact erased; the deck stays', async () => {
  const f = fixture()
  await f.useCases.report('a', DECK, copyright)
  await f.useCases.report('b', DECK, copyright)
  assert.deepEqual(await f.useCases.dismiss(1), { ok: true })
  assert.equal(f.statuses.get(DECK), 'approved')
  assert.deepEqual(
    f.reports.map((r) => [r.id, r.outcome, r.contact]),
    [
      [1, 'dismissed', null],
      [2, null, 'droits@editeur.example'],
    ],
  )
  assert.deepEqual(
    (await f.useCases.queue()).map((r) => r.id),
    [2],
  )
})

void test('the purge erases old contacts and deletes reports settled over a year ago', async () => {
  const f = fixture()
  await f.useCases.report('a', DECK, copyright) // 1: stays open
  await f.useCases.report('b', DECK, copyright) // 2: dismissed now
  await f.useCases.dismiss(2)
  f.later(REPORT_CONTACT_DAYS + 1)
  await f.useCases.report('c', DECK, copyright) // 3: recent
  assert.deepEqual(await f.useCases.purge(), { contacts: 1, reports: 0 })
  assert.deepEqual(
    f.reports.map((r) => [r.id, r.contact]),
    [
      [1, null],
      [2, null],
      [3, 'droits@editeur.example'],
    ],
  )
  f.later(SETTLED_REPORT_DAYS - REPORT_CONTACT_DAYS)
  assert.deepEqual(await f.useCases.purge(), { contacts: 1, reports: 1 })
  assert.deepEqual(
    f.reports.map((r) => r.id),
    [1, 3],
  )
})

void test('the form schema runs the same rules and marks the field each refusal is about', () => {
  const issue = (input: Record<string, string>) => {
    const parsed = deckReportSchema.safeParse({ ...copyright, ...input })
    return parsed.success
      ? null
      : [parsed.error.issues[0]?.path.join('.'), parsed.error.issues[0]?.message]
  }
  assert.equal(issue({}), null)
  assert.deepEqual(issue({ work: '' }), ['work', 'work_required'])
  assert.deepEqual(issue({ contact: '' }), ['contact', 'contact_required'])
  assert.deepEqual(issue({ contact: 'x@y' }), ['contact', 'invalid_contact'])
  assert.deepEqual(issue({ reason: 'other', details: '' }), ['details', 'details_required'])
  assert.deepEqual(issue({ reason: 'nope' }), ['reason', 'invalid_reason'])
  assert.deepEqual(issue({ work: 'x'.repeat(301) }), ['work', 'too_long'])
  assert.deepEqual(issue({ details: 'x'.repeat(2001) }), ['details', 'too_long'])
  // A long work does not count once the reason is not copyright (it is dropped).
  assert.equal(issue({ reason: 'illegal', work: 'x'.repeat(301), contact: '' }), null)
})

void test('the editor’s e-mail names the deck, the reason and the work, never the contact or details', () => {
  const email = deckReportEmail({
    to: 'equipe@engrami.test',
    origin: 'https://hub.example',
    admin: '/admin',
    reason: 'copyright',
    work: 'Netter, planches 12 à 40',
    path: { handle: 'alice', deckId: 'anatomie' },
  })
  assert.equal(email.to, 'equipe@engrami.test')
  assert.equal(email.subject, 'Signalement de deck : Droit d’auteur — alice/anatomie')
  assert.match(email.text, /Page : https:\/\/hub\.example\/fr\/d\/alice\/anatomie/)
  assert.match(email.text, /Œuvre concernée : Netter, planches 12 à 40/)
  assert.match(email.text, /https:\/\/hub\.example\/admin/)
  assert.doesNotMatch(email.text, /droits@|Les images/)
})

void test('the notifier writes to the team’s address, sends nothing without one, and never throws', async () => {
  const recorded: { kind: string; to: string; text: string | null }[] = []
  const payloadWith = (settings: () => Promise<unknown>) =>
    ({
      config: {
        serverURL: 'https://hub.example',
        routes: { admin: '/admin' },
        custom: {
          site: {
            extensions: {
              'email-journal': [
                {
                  record: async (_: unknown, email: (typeof recorded)[number]) => {
                    recorded.push({ kind: email.kind, to: email.to, text: email.text })
                  },
                },
              ],
            },
          },
        },
      },
      findGlobal: settings,
    }) as unknown as Parameters<typeof deckReportNotifier>[0]
  const notice = { id: 1, deck: DECK, reason: 'copyright' as const, work: 'Netter' }
  const path = async () => ({ handle: 'alice', deckId: 'anatomie' })
  await deckReportNotifier(
    payloadWith(async () => ({ teamEmail: 'equipe@engrami.test' })),
    path,
  )(notice)
  assert.deepEqual(
    recorded.map((r) => [r.kind, r.to]),
    [['deckReport', 'equipe@engrami.test']],
  )
  await deckReportNotifier(
    payloadWith(async () => ({ teamEmail: '' })),
    path,
  )(notice)
  await deckReportNotifier(
    payloadWith(async () => {
      throw new Error('database down')
    }),
    path,
  )(notice)
  assert.equal(recorded.length, 1)
})

void test('the Postgres store reads its rows back as reports and counts what it changed', async () => {
  const answers: Record<string, unknown>[][] = []
  let statements = 0
  const payload = {
    db: {
      sessions: {},
      drizzle: {
        execute: async () => {
          statements++
          return { rows: answers.shift() ?? [] }
        },
      },
    },
  } as unknown as Parameters<typeof payloadDeckReportsStore>[0]
  const store = payloadDeckReportsStore(payload)
  const row = {
    id: 5,
    deck_id: '7',
    reason: 'copyright',
    work: 'Netter',
    details: null,
    contact: 'droits@editeur.example',
    created_at: '2026-12-29T10:00:00.000Z',
    settled_at: null,
    outcome: null,
    handle: 'alice',
    deck_slug: 'anatomie',
  }
  answers.push([{ id: 5 }])
  assert.equal(
    await store.add({
      deck: DECK,
      reason: 'copyright',
      work: 'Netter',
      details: '',
      contact: null,
      at: NOW,
    }),
    5,
  )
  answers.push([row])
  assert.deepEqual(await store.byId(5), {
    id: 5,
    deck: 7,
    path: { handle: 'alice', deckId: 'anatomie' },
    reason: 'copyright',
    work: 'Netter',
    details: '',
    contact: 'droits@editeur.example',
    createdAt: NOW,
    settledAt: null,
    outcome: null,
  })
  answers.push([])
  assert.equal(await store.byId(6), null)
  answers.push([
    { ...row, reason: 'weird', outcome: 'hidden', settled_at: NOW, handle: null, contact: null },
  ])
  assert.deepEqual(
    (await store.open()).map((r) => [r.reason, r.outcome, r.settledAt, r.path, r.contact]),
    [['other', 'hidden', NOW, null, null]],
  )
  answers.push([{ id: 5 }])
  assert.equal(await store.settle(5, 'dismissed', NOW), true)
  answers.push([])
  assert.equal(await store.settle(5, 'dismissed', NOW), false)
  answers.push([{ id: 1 }, { id: 2 }])
  assert.equal(await store.settleDeck(DECK, 'hidden', NOW), 2)
  answers.push([{ id: 1 }], [{ id: 2 }, { id: 3 }])
  assert.deepEqual(await store.purge(reportRetention(NOW)), { contacts: 1, reports: 2 })
  assert.equal(statements, 9)
})
