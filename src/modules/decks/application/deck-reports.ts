/**
 * Deck reports (« Signaler ce deck »): anyone sends a notice about a published deck; the editor
 * hides the deck (with a reason the author reads) or dismisses the notice. The reporter's
 * contact is seen by the editor only and erased once the report is settled, or after
 * REPORT_CONTACT_DAYS; settled reports go after SETTLED_REPORT_DAYS. Refusals are returned,
 * never thrown.
 */
import {
  cleanReportText,
  deckReportFields,
  reportRetention,
  type DeckReportFields,
  type DeckReportInput,
  type DeckReportReason,
  type DeckReportRefusal,
} from '../domain/deck-report'
import type { DeckStatus } from '../domain/status'

/** The longest reason for hiding a deck, as for a rating. */
export const MAX_HIDE_REASON = 1000

export type DeckReportOutcome = 'hidden' | 'dismissed'

export type DeckReportsRefusal =
  DeckReportRefusal | 'not_found' | 'rate_limited' | 'reason_required'
export type DeckReportsResult = { ok: true } | { ok: false; error: DeckReportsRefusal }

export interface StoredDeckReport extends DeckReportFields {
  id: number
  deck: number
  createdAt: Date
  settledAt: Date | null
  outcome: DeckReportOutcome | null
}

/** A report with its deck's public path (null once the deck has no author). */
export interface QueuedDeckReport extends StoredDeckReport {
  path: { handle: string; deckId: string } | null
}

export interface DeckReportsStore {
  add(input: DeckReportFields & { deck: number; at: Date }): Promise<number>
  byId(id: number): Promise<StoredDeckReport | null>
  /** The reports not settled yet, oldest first. */
  open(): Promise<QueuedDeckReport[]>
  /** Settles one open report (its contact erased); false when it is missing or already settled. */
  settle(id: number, outcome: DeckReportOutcome, at: Date): Promise<boolean>
  /** Settles every open report of the deck (their contacts erased); how many. */
  settleDeck(deck: number, outcome: DeckReportOutcome, at: Date): Promise<number>
  /** Erases the contacts of reports sent before the first date, deletes those settled before the second. */
  purge(limits: {
    contactsBefore: Date
    settledBefore: Date
  }): Promise<{ contacts: number; reports: number }>
}

/** What the reports need of decks: their status, and the review's « Masquer ». */
export interface ReportedDecks {
  status(deck: number): Promise<DeckStatus | null>
  /** Hides the deck with a reason shown to its author (the review's hideDeck). */
  hide(deck: number, reason: string): Promise<void>
}

/** What the editor's e-mail says: never the reporter's contact or details. */
export interface DeckReportNotice {
  id: number
  deck: number
  reason: DeckReportReason
  work: string
}

export interface DeckReportsDeps {
  store: DeckReportsStore
  decks: ReportedDecks
  /** Counts one report sent with this key (the visitor's address); false once over the limit. */
  allow: (key: string) => boolean
  now: () => Date
  /** Tells the editor of a new report. */
  notify: (report: DeckReportNotice) => Promise<void>
}

const refuse = (error: DeckReportsRefusal): DeckReportsResult => ({ ok: false, error })
const done: DeckReportsResult = { ok: true }

export function deckReportsUseCases(deps: DeckReportsDeps) {
  const { store, decks, allow, now, notify } = deps
  return {
    /** Anyone reports a published deck; `key` is what the rate limit counts (the visitor's address). */
    async report(key: string, deck: number, input: DeckReportInput): Promise<DeckReportsResult> {
      if ((await decks.status(deck)) !== 'approved') return refuse('not_found')
      const fields = deckReportFields(input)
      if (!fields.ok) return refuse(fields.error)
      if (!allow(key)) return refuse('rate_limited')
      const id = await store.add({ ...fields.value, deck, at: now() })
      await notify({ id, deck, reason: fields.value.reason, work: fields.value.work })
      return done
    },

    /** The editor's queue: the open reports, oldest first. */
    queue: () => store.open(),

    /**
     * The editor hides the reported deck with a reason its author reads (a deck hidden meanwhile
     * keeps its own); every open report of the deck is settled with it.
     */
    async hide(id: number, reason: unknown): Promise<DeckReportsResult> {
      const text = cleanReportText(reason)
      if (text === '') return refuse('reason_required')
      if (text.length > MAX_HIDE_REASON) return refuse('too_long')
      const report = await store.byId(id)
      if (report?.settledAt !== null) return refuse('not_found')
      const status = await decks.status(report.deck)
      if (status === null) return refuse('not_found')
      if (status !== 'hidden') await decks.hide(report.deck, text)
      await store.settleDeck(report.deck, 'hidden', now())
      return done
    },

    /** The editor dismisses one report: the deck stays as it is. */
    async dismiss(id: number): Promise<DeckReportsResult> {
      return (await store.settle(id, 'dismissed', now())) ? done : refuse('not_found')
    },

    /** The daily purge (module.ts). */
    purge: () => store.purge(reportRetention(now())),
  }
}
