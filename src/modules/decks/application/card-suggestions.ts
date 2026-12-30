/**
 * Card suggestions (« Suggérer une correction »): a signed-in learner proposes a new value for one
 * field of one note of a published deck; the hub opens an issue in the deck's linked repository
 * through the Engrami GitHub App. No learner text is stored once the issue exists: the stored row
 * keeps only where the issue is, the account (for the limits and for abuse), and the hash of the
 * token in the issue's « Signaler un abus » link. Refusals are returned, never thrown.
 */
import {
  checkSuggestion,
  renderIssue,
  SUGGESTION_LABEL,
  type SuggestionInput,
  type SuggestionRefusal,
} from '../domain/card-suggestion'
import type { RecordId } from '../domain/model'
import { cardLabel } from '../domain/note-index'
import { deckPagePath } from '../domain/serving'
import type { Note, Notetype } from '../domain/preview'
import { visibleText, type FieldText } from '../domain/visible-text'
import type { GitHubIssues } from './github'
import type { DeckLink, GithubLinksStore } from './github-links'
import { NOTE_SEARCH_LIMIT, type NoteHit, type NoteSearchStore } from './note-search'

/** Suggestions an account sends per hour and per day, and a deck receives per day. */
export const CARD_SUGGESTION_LIMITS = { perHour: 5, perDay: 20, perDeckPerDay: 30 }

/** The customer link is erased after this many days, the row after this many more. */
export const SUGGESTION_CUSTOMER_DAYS = 90
export const SUGGESTION_ROW_DAYS = 365

/** Longest note of an abuse report, and longest reason of a block (characters). */
export const MAX_REPORT_NOTE = 1000
export const MAX_BLOCK_REASON = 1000

/** The deck facts of the issue are cut to this many characters each. */
const FACT_LENGTH = 300

const DAY_MS = 86_400_000

/** What the purge erases at `at`: the accounts of older rows, and the rows older still. */
export const suggestionRetention = (at: Date) => ({
  customersBefore: new Date(at.getTime() - SUGGESTION_CUSTOMER_DAYS * DAY_MS),
  rowsBefore: new Date(at.getTime() - SUGGESTION_ROW_DAYS * DAY_MS),
})

export type SuggestionSendRefusal =
  | SuggestionRefusal
  | 'not_found'
  | 'not_linked'
  | 'blocked'
  | 'rate_limited'
  | 'note_changed'
  | 'unavailable'
export type SuggestionSendResult =
  { ok: true; issueUrl: string } | { ok: false; error: SuggestionSendRefusal }

export type SuggestionOutcome = 'dismissed' | 'blocked'

export interface DeckRef {
  handle: string
  deckId: string
}

/** A published (approved) deck's edition, as of its latest version. */
export interface SuggestionTarget {
  deck: RecordId
  /** The edition's record id, the key of the notes index. */
  edition: RecordId
  /** The edition's code, as stored. */
  code: string
  deckName: string
  version: string
}

export interface SuggestionUsage {
  /** Suggestions of the account in the last hour and in the last day. */
  accountHour: number
  accountDay: number
  /** Suggestions on the deck in the last day, from every account. */
  deckDay: number
}

export type ReportResult =
  { outcome: 'reported'; deck: RecordId } | { outcome: 'already' } | { outcome: 'unknown' }

export interface CardSuggestionsStore {
  /**
   * The deck at this public address when it is published and not hidden, with the latest version
   * of the edition; `null` otherwise.
   */
  target(ref: DeckRef, edition: string): Promise<SuggestionTarget | null>
  isBlocked(customer: RecordId): Promise<boolean>
  /** The rows created in the windows ending at `at`, those still being sent included. */
  usage(customer: RecordId, deck: RecordId, at: Date): Promise<SuggestionUsage>
  /** Records the suggestion before its issue exists (to know its id); the id. */
  add(row: {
    deck: RecordId
    edition: string
    version: string
    guid: string
    field: string
    customer: RecordId
    reportTokenHash: string
    at: Date
  }): Promise<number>
  /** Records where the issue is. */
  complete(id: number, issue: { number: number; url: string }): Promise<void>
  /** Deletes a row whose issue was not created. */
  remove(id: number): Promise<void>
  /**
   * Records the abuse report when the token's hash is the row's and nobody reported it yet
   * (`reported`); a row already reported keeps its first note (`already`); a wrong hash or a
   * missing row is `unknown`.
   */
  report(id: number, tokenHash: string, note: string, at: Date): Promise<ReportResult>
  /** Settles a reported, unsettled suggestion; false when it is none. */
  settle(id: number, outcome: SuggestionOutcome, at: Date): Promise<boolean>
  /**
   * Forbids the account to suggest (once: a second block keeps the first) and settles its open
   * reported suggestions as `blocked`. Whether the account was not blocked yet.
   */
  block(customer: RecordId, reason: string, at: Date): Promise<boolean>
  /** Erases the customer of the rows created before the first date, deletes those before the second. */
  purge(limits: {
    customersBefore: Date
    rowsBefore: Date
  }): Promise<{ customers: number; rows: number }>
}

/** What the editor's e-mail says (Task 8): which suggestion, on which deck. Never learner text. */
export interface SuggestionReportNotice {
  id: number
  deck: RecordId
}

export interface CardSuggestionsDeps {
  store: CardSuggestionsStore
  notes: Pick<NoteSearchStore, 'search' | 'note' | 'notetypes'>
  links: Pick<GithubLinksStore, 'forDeck' | 'markBroken' | 'refreshName'>
  github: GitHubIssues
  /** Counts one send in the process-wide backstop; false once over its limit. */
  allow: () => boolean
  now: () => Date
  /** 32 random bytes in base64url. */
  token: () => string
  /** sha256 hex of a token. */
  hash: (token: string) => string
  /** Logs a failure that does not reach the learner (never learner text or tokens). */
  log: (message: string, data: Record<string, unknown>) => void
  /** Tells the editor of a new abuse report. */
  notify: (report: SuggestionReportNotice) => Promise<void>
  /** The site's public origin, without a trailing slash (`https://example.test`). */
  origin: string
  /** The site's domain, as the issue names it (`example.test`). */
  site: string
}

export interface SuggestedField {
  name: string
  /** The field as stored. */
  html: string
  text: FieldText
}

export interface SuggestedNote {
  guid: string
  notetype: string
  deckName: string
  /** The latest version of the edition: the one the learner sees. */
  version: string
  fields: SuggestedField[]
}

/** A note and its notetype as the preview renders them (read from the note index). */
export interface SuggestedCard {
  note: Note
  notetype: Notetype
}

const clip = (text: string, length = FACT_LENGTH): string =>
  Array.from(text).slice(0, length).join('')

const refuse = (error: SuggestionSendRefusal): SuggestionSendResult => ({ ok: false, error })

/**
 * Whether a deck's link takes learners' suggestions: it works (not broken) and its author turned
 * « Receive learners' suggestions » on. Anything else is refused as an unlinked deck is.
 */
export const takesSuggestions = (link: DeckLink | null): link is DeckLink =>
  link !== null && link.broken === null && link.suggestions

export function cardSuggestionsUseCases(deps: CardSuggestionsDeps) {
  const { store, notes, links, github, now } = deps

  /** The target of a deck whose link works and takes suggestions, or why not. */
  const open = async (ref: DeckRef, edition: string) => {
    const target = await store.target(ref, edition)
    if (!target) return { error: 'not_found' as const }
    const link = await links.forDeck(target.deck)
    if (!takesSuggestions(link)) return { error: 'not_linked' as const }
    return { target, link }
  }

  return {
    /**
     * Whether the page can take suggestions for this edition: `not_found` (no published deck or
     * edition), `not_linked` (no working link to a repository, or suggestions off), or the facts
     * the page shows.
     */
    async access(
      ref: DeckRef,
      edition: string,
    ): Promise<
      | { kind: 'open'; code: string; deckName: string; version: string }
      | { kind: 'not_found' | 'not_linked' }
    > {
      const found = await open(ref, edition)
      if ('error' in found) return { kind: found.error }
      const { code, deckName, version } = found.target
      return { kind: 'open', code, deckName, version }
    },

    /** The note and its notetype for the preview (never read from deck.json), or null. */
    async card(ref: DeckRef, edition: string, guid: string): Promise<SuggestedCard | null> {
      const found = await open(ref, edition)
      if ('error' in found) return null
      const note = await notes.note(found.target.edition, guid)
      if (!note) return null
      const [notetype] = await notes.notetypes(found.target.edition, [note.notetype])
      if (!notetype) return null
      return {
        note: { notetype: note.notetype, fields: Object.fromEntries(note.fields), tags: [] },
        notetype,
      }
    },

    /** The note's fields as stored and as text, or null (the page shows « not found »). */
    async note(ref: DeckRef, edition: string, guid: string): Promise<SuggestedNote | null> {
      const found = await open(ref, edition)
      if ('error' in found) return null
      const note = await notes.note(found.target.edition, guid)
      if (!note) return null
      const [notetype] = await notes.notetypes(found.target.edition, [note.notetype])
      return {
        guid: note.guid,
        notetype: notetype?.name ?? note.notetype,
        deckName: found.target.deckName,
        version: found.target.version,
        fields: note.fields.map(([name, html]) => ({ name, html, text: visibleText(html) })),
      }
    },

    async search(ref: DeckRef, edition: string, query: string): Promise<NoteHit[]> {
      const found = await open(ref, edition)
      if ('error' in found) return []
      const hits = await notes.search(found.target.edition, query, NOTE_SEARCH_LIMIT)
      const used = [...new Set(hits.map((hit) => hit.notetype))]
      const notetypes = new Map(
        (await notes.notetypes(found.target.edition, used)).map((one) => [one.id, one]),
      )
      return hits.map((hit) => ({
        guid: hit.guid,
        ...cardLabel(notetypes.get(hit.notetype), hit.fields),
      }))
    },

    /** Opens the issue for the signed-in learner's suggestion. */
    async send(
      customer: RecordId,
      ref: DeckRef,
      input: SuggestionInput,
    ): Promise<SuggestionSendResult> {
      if (!input.edition.trim() || !input.guid.trim() || !input.field.trim()) {
        return refuse('invalid')
      }
      // The locale builds the report address: it comes from a request, so it is checked at runtime.
      if (!['fr', 'en'].includes(input.locale)) return refuse('invalid')
      const found = await open(ref, input.edition)
      if ('error' in found) return refuse(found.error)
      const { target, link } = found
      if (await store.isBlocked(customer)) return refuse('blocked')

      // The note as the edition's latest version has it: a guid or a field that is gone means the
      // deck changed under the learner. What is stored and printed is the index's own spelling.
      const note = await notes.note(target.edition, input.guid)
      const entry = note?.fields.find(([name]) => name === input.field)
      if (!note || !entry) return refuse('note_changed')
      const [fieldName, stored] = entry
      const field = visibleText(stored)
      const checked = checkSuggestion(input, field, stored)
      if (!checked.ok) return refuse(checked.error)
      const [notetype] = await notes.notetypes(target.edition, [note.notetype])
      const token = deps.token()
      const render = (id: number) =>
        renderIssue({
          deckName: clip(target.deckName),
          deckUrl: `${deps.origin}${deckPagePath(input.locale, ref.handle, ref.deckId)}`,
          edition: clip(target.code),
          version: clip(target.version),
          guid: clip(note.guid),
          notetype: clip(notetype?.name ?? note.notetype),
          field: clip(fieldName),
          question: cardLabel(notetype, note.fields).question,
          stored,
          currentText: field.kind === 'rich' ? null : field.text,
          proposedText: field.kind === 'rich' ? null : (input.text ?? null),
          proposedHtml: checked.proposal,
          described: field.kind === 'rich' ? (input.described ?? null) : null,
          why: checked.why,
          name: checked.name,
          reportUrl: `${deps.origin}/${input.locale}/suggestions/signaler/${id}?t=${token}`,
          site: deps.site,
          locale: input.locale,
        })

      // The row first (its id is in the issue), then the limits counted with it: two simultaneous
      // sends both see each other, so neither slips under the limit.
      const at = now()
      const id = await store.add({
        deck: target.deck,
        edition: target.code,
        version: target.version,
        guid: note.guid,
        field: fieldName,
        customer,
        reportTokenHash: deps.hash(token),
        at,
      })
      // From here on, anything that stops before the issue exists deletes the row.
      let created
      try {
        const usage = await store.usage(customer, target.deck, at)
        if (
          usage.accountHour > CARD_SUGGESTION_LIMITS.perHour ||
          usage.accountDay > CARD_SUGGESTION_LIMITS.perDay ||
          usage.deckDay > CARD_SUGGESTION_LIMITS.perDeckPerDay
        ) {
          await store.remove(id)
          return refuse('rate_limited')
        }
        // The site-wide backstop counts only what is about to reach GitHub.
        if (!deps.allow()) {
          await store.remove(id)
          return refuse('rate_limited')
        }
        created = await github.createIssue(
          {
            installation: link.installation,
            repositoryId: link.repositoryId,
            owner: link.owner,
            name: link.name,
          },
          { ...render(id), label: SUGGESTION_LABEL },
        )
      } catch (error) {
        await store.remove(id)
        throw error
      }
      if (!created.ok) {
        // Nothing stays of a suggestion that did not reach GitHub (it does not count either).
        await store.remove(id)
        if (created.error === 'unavailable') return refuse('unavailable')
        await links.markBroken(
          target.deck,
          created.error === 'gone' ? 'uninstalled' : 'issues_disabled',
        )
        return refuse('not_linked')
      }
      // The issue exists: a failure to record it must not make the learner send it again.
      try {
        await store.complete(id, { number: created.number, url: created.url })
        // A renamed or transferred repository: GitHub's answer names where it is now.
        const details = created.details ?? {}
        if (
          created.owner !== link.owner ||
          created.name !== link.name ||
          Object.keys(details).length > 0
        ) {
          await links.refreshName(target.deck, created.owner, created.name, details)
        }
      } catch (error) {
        deps.log('card suggestion: the issue exists but its record was not completed', {
          suggestion: id,
          err: error,
        })
      }
      return { ok: true, issueUrl: created.url }
    },

    /**
     * An abuse report from the issue's link: the token is the proof of having read the issue. A
     * second report of the same suggestion is accepted and changes nothing.
     */
    async report(
      id: number,
      token: string,
      note: string,
    ): Promise<{ ok: true } | { ok: false; error: 'not_found' | 'too_long' }> {
      const text = note.trim()
      if (text.length > MAX_REPORT_NOTE) return { ok: false, error: 'too_long' }
      const result = await store.report(id, deps.hash(token), text, now())
      if (result.outcome === 'unknown') return { ok: false, error: 'not_found' }
      if (result.outcome === 'reported') await deps.notify({ id, deck: result.deck })
      return { ok: true }
    },

    /** The editor keeps the account's right to suggest: the reported suggestion is settled. */
    async dismiss(id: number): Promise<boolean> {
      return store.settle(id, 'dismissed', now())
    },

    /** The editor blocks the account from suggesting; its open reports are settled. */
    async block(
      customer: RecordId,
      reason: string,
    ): Promise<{ ok: true } | { ok: false; error: 'reason_required' | 'too_long' }> {
      const text = reason.trim()
      if (text === '') return { ok: false, error: 'reason_required' }
      if (text.length > MAX_BLOCK_REASON) return { ok: false, error: 'too_long' }
      await store.block(customer, text, now())
      return { ok: true }
    },

    /** The daily purge (module.ts): customers after 90 days, rows after a year. */
    purge: (at: Date = now()) => store.purge(suggestionRetention(at)),
  }
}
