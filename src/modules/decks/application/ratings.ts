/**
 * Deck ratings (« Avis »): a star rating and an optional comment from a follower, an optional
 * answer from the owner, reports and the admin's moderation. It speaks of a `subject` and a
 * `person`, never of decks or customers, and imports nothing from the module: refusals are its
 * own union, returned and never thrown.
 */

export const RATINGS_PAGE_SIZE = 20
export const MAX_RATING_TEXT = 1000
export const MAX_REPORT_NOTE = 500
export const REPORT_REASONS = ['spam', 'offensive', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

export type Permission = 'ok' | 'not_following' | 'own_subject' | 'no_subject'

export type RatingRefusal =
  | 'invalid_rating'
  | 'too_long'
  | 'empty_answer'
  | 'not_following'
  | 'own_subject'
  | 'no_subject'
  | 'no_identity'
  | 'not_found'
  | 'not_owner'
  | 'own_rating'
  | 'invalid_reason'
  | 'reason_required'
  | 'rate_limited'
export type RatingOutcome = { ok: true } | { ok: false; error: RatingRefusal }

export interface RatingSummary {
  average: number
  count: number
}
export interface PublicIdentity {
  nameId: number
  handle: string
}
export interface RatingSubject {
  ownerPerson: number | null
  visible: boolean
}
export interface RatingSubjects {
  canReview(person: number, subject: number): Promise<Permission>
  publicIdentity(person: number): Promise<PublicIdentity | null>
  subject(subject: number): Promise<RatingSubject | null>
}

export interface StoredRating {
  id: number
  subject: number
  /** Null once the reviewer's account is deleted. */
  person: number | null
  nameId: number
  handle: string
  stars: number
  body: string
  answer: string | null
  answeredAt: Date | null
  hidden: boolean
  createdAt: Date
  updatedAt: Date
}
export interface StoredReport {
  reason: ReportReason
  note: string
  at: Date
}

export interface RatingsStore {
  ofPerson(subject: number, person: number): Promise<StoredRating | null>
  byId(id: number): Promise<StoredRating | null>
  /** Creates or replaces (stars, body, updatedAt) the person's rating; keeps answer and hidden. One per (subject, person) under concurrency. */
  save(input: {
    subject: number
    person: number
    nameId: number
    stars: number
    body: string
    at: Date
  }): Promise<void>
  /** Deletes the rating and its reports, in one statement. */
  remove(id: number): Promise<void>
  setAnswer(id: number, answer: string | null, at: Date | null): Promise<void>
  /** Visible ratings of the subject, newest first, without `exceptPerson`'s. */
  list(
    subject: number,
    options: { offset: number; limit: number; exceptPerson: number | null },
  ): Promise<StoredRating[]>
  /** Over the subject's visible ratings; average 0 when count is 0. */
  summary(subject: number): Promise<RatingSummary>
  /** Once per (rating, person): a second report changes nothing. */
  report(input: {
    rating: number
    person: number
    reason: ReportReason
    note: string
    at: Date
  }): Promise<void>
  reportedBy(person: number, ratings: readonly number[]): Promise<Set<number>>
  /** Ratings with unhandled reports, oldest unhandled report first, with those reports. */
  reported(): Promise<{ rating: StoredRating; reports: StoredReport[] }[]>
  /** false when the rating does not exist. Both mark its reports handled at `at`. */
  hide(id: number, reason: string, at: Date): Promise<boolean>
  dismiss(id: number, at: Date): Promise<boolean>
  /** One statement: deletes the person's reports, sets their ratings' person to null. */
  forgetPerson(person: number): Promise<void>
}

export interface RatingsDeps {
  store: RatingsStore
  subjects: RatingSubjects
  /** Counts one write of `person`; false once over the limit. */
  allowWrite: (person: number) => boolean
  now: () => Date
  /** Told of a subject whose visible ratings changed (the caller keeps its read model current). */
  changed: (subject: number) => Promise<void>
}

export type ViewerPermission = 'ok' | 'signed_out' | 'not_following' | 'own_subject' | 'no_identity'

export interface RatingView {
  id: number
  handle: string
  /** The reviewer's account is gone. */
  deleted: boolean
  stars: number
  body: string
  createdAt: Date
  hidden: boolean
  answer: { text: string; at: Date; ownerGone: boolean } | null
  canAnswer: boolean
  canReport: boolean
  reported: boolean
}

export interface RatingsPage {
  subject: number
  summary: RatingSummary
  permission: ViewerPermission
  /** The viewer's own rating (even hidden), shown above the list and left out of it. */
  own: RatingView | null
  items: RatingView[]
  page: number
  pageCount: number
}

/**
 * Text as stored: `\r\n` and `\r` become `\n`, C0 control characters other than `\n` and `\t`
 * are removed, then it is trimmed. Anything but a string is empty.
 */
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, '')
    .trim()
}

const refuse = (error: RatingRefusal): RatingOutcome => ({ ok: false, error })
const done: RatingOutcome = { ok: true }

const isStars = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
const isReason = (value: unknown): value is ReportReason =>
  (REPORT_REASONS as readonly unknown[]).includes(value)

export function ratingsUseCases(deps: RatingsDeps) {
  const { store, subjects, allowWrite, now, changed } = deps

  /** The rating and its subject when both can still be seen: what answering and reporting act on. */
  const shown = async (id: number) => {
    const rating = await store.byId(id)
    if (!rating || rating.hidden) return null
    const subject = await subjects.subject(rating.subject)
    return subject?.visible ? { rating, subject } : null
  }

  return {
    /** The ratings of a visible subject as `viewer` sees them; null for a missing or hidden one. */
    async page(
      subjectId: number,
      viewer: number | null,
      requested: string | undefined,
    ): Promise<RatingsPage | null> {
      const subject = await subjects.subject(subjectId)
      if (!subject?.visible) return null

      let permission: ViewerPermission = 'signed_out'
      if (viewer !== null) {
        const can = await subjects.canReview(viewer, subjectId)
        if (can === 'no_subject') return null
        permission = can
        if (can === 'ok' && !(await subjects.publicIdentity(viewer))) permission = 'no_identity'
      }

      const [summary, own] = await Promise.all([
        store.summary(subjectId),
        viewer === null ? null : store.ofPerson(subjectId, viewer),
      ])
      const listed = summary.count - (own && !own.hidden ? 1 : 0)
      const pageCount = Math.max(0, Math.ceil(listed / RATINGS_PAGE_SIZE))
      const wanted =
        requested !== undefined && /^[1-9]\d{0,5}$/.test(requested) ? Number(requested) : 1
      const page = Math.max(1, Math.min(wanted, pageCount))

      const rows = await store.list(subjectId, {
        offset: (page - 1) * RATINGS_PAGE_SIZE,
        limit: RATINGS_PAGE_SIZE,
        exceptPerson: viewer,
      })
      const reported =
        viewer === null || rows.length === 0
          ? new Set<number>()
          : await store.reportedBy(
              viewer,
              rows.map((row) => row.id),
            )
      const view = (row: StoredRating): RatingView => ({
        id: row.id,
        handle: row.handle,
        deleted: row.person === null,
        stars: row.stars,
        body: row.body,
        createdAt: row.createdAt,
        hidden: row.hidden,
        answer:
          row.answer !== null && row.answeredAt
            ? { text: row.answer, at: row.answeredAt, ownerGone: subject.ownerPerson === null }
            : null,
        canAnswer: viewer !== null && viewer === subject.ownerPerson && !row.hidden,
        canReport: viewer !== null && viewer !== row.person && !row.hidden && !reported.has(row.id),
        reported: reported.has(row.id),
      })
      return {
        subject: subjectId,
        summary,
        permission,
        own: own ? view(own) : null,
        items: rows.map(view),
        page,
        pageCount,
      }
    },

    /** Creates or edits `person`'s rating of the subject (stars, then text, permission, identity, limit). */
    async save(
      person: number,
      subject: number,
      stars: unknown,
      body: unknown,
    ): Promise<RatingOutcome> {
      if (!isStars(stars)) return refuse('invalid_rating')
      const text = cleanText(body)
      if (text.length > MAX_RATING_TEXT) return refuse('too_long')
      const can = await subjects.canReview(person, subject)
      if (can !== 'ok') return refuse(can)
      const identity = await subjects.publicIdentity(person)
      if (!identity) return refuse('no_identity')
      if (!allowWrite(person)) return refuse('rate_limited')
      await store.save({ subject, person, nameId: identity.nameId, stars, body: text, at: now() })
      await changed(subject)
      return done
    },

    /** The reviewer deletes their rating, whatever its state; anyone else gets `not_found`. */
    async remove(person: number, id: number): Promise<RatingOutcome> {
      const rating = await store.byId(id)
      if (rating?.person !== person) return refuse('not_found')
      await store.remove(id)
      await changed(rating.subject)
      return done
    },

    /** The subject's owner answers a shown rating; a second answer replaces the first. */
    async answer(person: number, id: number, text: unknown): Promise<RatingOutcome> {
      const found = await shown(id)
      if (!found) return refuse('not_found')
      if (found.subject.ownerPerson !== person) return refuse('not_owner')
      const answer = cleanText(text)
      if (answer === '') return refuse('empty_answer')
      if (answer.length > MAX_RATING_TEXT) return refuse('too_long')
      if (!allowWrite(person)) return refuse('rate_limited')
      await store.setAnswer(id, answer, now())
      return done
    },

    /** The owner deletes their answer, even once the review is hidden (as its reviewer can delete it). */
    async removeAnswer(person: number, id: number): Promise<RatingOutcome> {
      const rating = await store.byId(id)
      if (!rating) return refuse('not_found')
      const subject = await subjects.subject(rating.subject)
      if (!subject?.visible) return refuse('not_found')
      if (subject.ownerPerson !== person) return refuse('not_owner')
      await store.setAnswer(id, null, null)
      return done
    },

    /** Anyone but the reviewer reports a shown rating; a second report is accepted and changes nothing. */
    async report(
      person: number,
      id: number,
      reason: unknown,
      note: unknown,
    ): Promise<RatingOutcome> {
      const found = await shown(id)
      if (!found) return refuse('not_found')
      if (found.rating.person === person) return refuse('own_rating')
      if (!isReason(reason)) return refuse('invalid_reason')
      const text = cleanText(note)
      if (text.length > MAX_REPORT_NOTE) return refuse('too_long')
      if (reason === 'other' && text === '') return refuse('reason_required')
      if (!allowWrite(person)) return refuse('rate_limited')
      await store.report({ rating: id, person, reason, note: text, at: now() })
      return done
    },

    reported: () => store.reported(),

    /** Hides a rating with a reason (admin); its reports are handled with it. */
    async hide(id: number, reason: unknown): Promise<RatingOutcome> {
      const text = cleanText(reason)
      if (text === '') return refuse('reason_required')
      if (text.length > MAX_RATING_TEXT) return refuse('too_long')
      const rating = await store.byId(id)
      if (!rating || !(await store.hide(id, text, now()))) return refuse('not_found')
      await changed(rating.subject)
      return done
    },

    /** Marks a rating's reports handled without hiding it (admin). */
    async dismiss(id: number): Promise<RatingOutcome> {
      return (await store.dismiss(id, now())) ? done : refuse('not_found')
    },

    /** Account deletion: the person's reports go, their ratings stay without a person. */
    forgetPerson: (person: number) => store.forgetPerson(person),
  }
}
