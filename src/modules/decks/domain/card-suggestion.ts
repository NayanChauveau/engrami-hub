import { proposeHtml, type FieldText } from './visible-text'

/**
 * A learner's suggested fix for one field of a card, and the GitHub issue the hub opens for the
 * deck's author. Pure rules: nothing here reads or writes anything.
 */
export const SUGGESTION_LABEL = 'engrami-suggestion'

/** Longest described fix or reason, in characters. */
export const MAX_DESCRIBED = 2000
export const MAX_WHY = 1000
export const MAX_NAME = 60
/** GitHub refuses a body over 65,536 characters; the issue stays well under. */
export const MAX_BODY = 60_000
/** Longest part of the card's question in the issue's title (characters). */
const TITLE_QUESTION = 80

export type SuggestionLocale = 'fr' | 'en'

export interface SuggestionInput {
  edition: string
  guid: string
  field: string
  text?: string
  described?: string
  why?: string
  name?: string
  locale: SuggestionLocale
}

export type SuggestionRefusal = 'invalid' | 'unknown_media' | 'empty' | 'unchanged' | 'too_long'

export type SuggestionCheck =
  | { ok: true; proposal: string | null; name: string | null; why: string | null }
  | { ok: false; error: SuggestionRefusal }

const trimmed = (value: string | undefined): string | null => {
  const text = (value ?? '').trim()
  return text === '' ? null : text
}

/**
 * `proposal` is the HTML to propose, or null when the author applies the change by hand. `name` and
 * `why` come back trimmed, null when blank: the caller uses these, not the raw input.
 */
export function checkSuggestion(
  input: SuggestionInput,
  field: FieldText,
  stored: string,
): SuggestionCheck {
  if (!input.edition.trim() || !input.guid.trim() || !input.field.trim()) {
    return { ok: false, error: 'invalid' }
  }
  const name = trimmed(input.name)
  const why = trimmed(input.why)
  if ((why ?? '').length > MAX_WHY || (name ?? '').length > MAX_NAME) {
    return { ok: false, error: 'too_long' }
  }
  if (field.kind === 'rich') {
    if (input.text !== undefined || input.described === undefined) {
      return { ok: false, error: 'invalid' }
    }
    if (input.described.length > MAX_DESCRIBED) return { ok: false, error: 'too_long' }
    if (input.described.trim() === '') return { ok: false, error: 'empty' }
    return { ok: true, proposal: null, name, why }
  }
  if (input.described !== undefined || input.text === undefined) {
    return { ok: false, error: 'invalid' }
  }
  const proposal = proposeHtml(stored, input.text)
  return proposal.ok
    ? { ok: true, proposal: proposal.html, name, why }
    : { ok: false, error: proposal.error }
}

export interface IssueFacts {
  deckName: string
  deckUrl: string
  edition: string
  version: string
  guid: string
  notetype: string
  field: string
  /**
   * The card's question as the learner reads it (note-index `cardLabel`), already computed by the
   * caller: the title shows it, the body names the note by its guid.
   */
  question: string
  stored: string
  currentText: string | null
  proposedText: string | null
  proposedHtml: string | null
  described: string | null
  why: string | null
  name: string | null
  reportUrl: string
  /** The site's domain, from the site configuration. */
  site: string
  locale: SuggestionLocale
}

interface IssueTexts {
  titlePrefix: string
  anonymous: (site: string) => string
  named: (name: string, site: string) => string
  deck: string
  edition: string
  version: string
  note: string
  notetype: string
  field: string
  stored: string
  current: string
  proposed: string
  proposedHtml: string
  described: string
  why: string
  manual: string
  report: string
  truncated: string
  about: (site: string) => string
}

const TEXTS: Record<SuggestionLocale, IssueTexts> = {
  fr: {
    titlePrefix: 'Correction suggérée',
    anonymous: (site) => `Suggestion d'un apprenant sur ${site}`,
    named: (name, site) => `Suggestion de ${name}, apprenant sur ${site}`,
    deck: 'Deck',
    edition: 'Édition',
    version: 'Version vue',
    note: 'Note',
    notetype: 'Type de note',
    field: 'Champ',
    stored: 'Valeur stockée',
    current: 'Texte actuel',
    proposed: 'Texte proposé',
    proposedHtml: 'HTML proposé',
    described: 'Correction décrite',
    why: 'Pourquoi',
    manual: 'À reporter à la main : la mise en forme de ce champ ne permet pas de proposer le HTML',
    report: 'Signaler un abus',
    truncated: '… (tronqué)',
    about: (site) => `${site} est un site de partage de decks Anki.`,
  },
  en: {
    titlePrefix: 'Suggested fix',
    anonymous: (site) => `Suggestion from a learner on ${site}`,
    named: (name, site) => `Suggestion from ${name}, a learner on ${site}`,
    deck: 'Deck',
    edition: 'Edition',
    version: 'Version seen',
    note: 'Note',
    notetype: 'Note type',
    field: 'Field',
    stored: 'Stored value',
    current: 'Current text',
    proposed: 'Proposed text',
    proposedHtml: 'Proposed HTML',
    described: 'Described fix',
    why: 'Why',
    manual: "Apply by hand: this field's formatting does not allow proposing the HTML",
    report: 'Report abuse',
    truncated: '… (truncated)',
    about: (site) => `${site} is a site for sharing Anki decks.`,
  },
}

/** A code fence one backtick longer than the longest run in the text, at least three. */
export function fence(text: string, info = ''): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = '`'.repeat(Math.max(3, longest + 1))
  return `${ticks}${info}\n${text}\n${ticks}`
}

/** Inline code that cannot be closed early: backticks and line breaks are dropped. */
function inline(value: string): string {
  return `\`${value
    .replace(/`/g, '')
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim()}\``
}

function lineDiff(current: string, proposed: string): string {
  const a = current.split('\n')
  const b = proposed.split('\n')
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++
  }
  return [
    ...a.slice(head, a.length - tail).map((line) => `-${line}`),
    ...b.slice(head, b.length - tail).map((line) => `+${line}`),
  ].join('\n')
}

function titleOf(facts: IssueFacts, t: IssueTexts): string {
  const flat = (value: string) => value.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  // Cut by code points so a surrogate pair is never split.
  const chars = Array.from(flat(facts.question))
  const question =
    chars.length <= TITLE_QUESTION
      ? chars.join('')
      : `${chars
          .slice(0, TITLE_QUESTION - 1)
          .join('')
          .trimEnd()}…`
  return [t.titlePrefix, flat(facts.field), question].filter((part) => part !== '').join(' · ')
}

/** The first `units` UTF-16 units of the text, cut on a code point boundary, then the marker. */
function cut(text: string, units: number, marker: string): string {
  let kept = ''
  for (const char of text) {
    if (kept.length + char.length > units) break
    kept += char
  }
  return `${kept}\n${marker}`
}

type Cuttable =
  'stored' | 'proposedHtml' | 'diff' | 'currentText' | 'proposedText' | 'described' | 'why'

function build(facts: IssueFacts, t: IssueTexts, cuts: Partial<Record<Cuttable, number>>): string {
  const block = (heading: string, content: string) => `### ${heading}\n\n${content}`
  const limit = (key: Cuttable, text: string) => {
    const units = cuts[key]
    return units === undefined ? text : cut(text, units, t.truncated)
  }
  const sections: string[] = [
    facts.name === null ? t.anonymous(facts.site) : t.named(inline(facts.name), facts.site),
    [
      `- ${t.deck}: ${inline(facts.deckName)} ${facts.deckUrl}`,
      `- ${t.edition}: ${inline(facts.edition)}`,
      `- ${t.version}: ${inline(facts.version)}`,
      `- ${t.note}: ${inline(facts.guid)}`,
      `- ${t.notetype}: ${inline(facts.notetype)}`,
      `- ${t.field}: ${inline(facts.field)}`,
    ].join('\n'),
    block(t.stored, fence(limit('stored', facts.stored), 'html')),
  ]
  if (facts.described !== null) {
    sections.push(block(t.described, fence(limit('described', facts.described))))
  } else if (facts.currentText !== null && facts.proposedText !== null) {
    sections.push(
      block(t.current, fence(limit('currentText', facts.currentText))),
      block(t.proposed, fence(limit('proposedText', facts.proposedText))),
      fence(limit('diff', lineDiff(facts.currentText, facts.proposedText)), 'diff'),
      facts.proposedHtml === null
        ? t.manual
        : block(t.proposedHtml, fence(limit('proposedHtml', facts.proposedHtml), 'html')),
    )
  }
  if (facts.why !== null) sections.push(block(t.why, fence(limit('why', facts.why))))
  sections.push(`---\n${t.about(facts.site)} [${t.report}](${facts.reportUrl})`)
  return sections.join('\n\n')
}

export function renderIssue(facts: IssueFacts): { title: string; body: string } {
  const t = TEXTS[facts.locale]
  const lengths: Record<Cuttable, number> = {
    stored: facts.stored.length,
    proposedHtml: facts.proposedHtml?.length ?? 0,
    currentText: facts.currentText?.length ?? 0,
    proposedText: facts.proposedText?.length ?? 0,
    described: facts.described?.length ?? 0,
    why: facts.why?.length ?? 0,
    diff:
      facts.currentText !== null && facts.proposedText !== null
        ? lineDiff(facts.currentText, facts.proposedText).length
        : 0,
  }
  const cuts: Partial<Record<Cuttable, number>> = {}
  let body = build(facts, t, cuts)
  // Over the limit: shorten the blocks in turn, the stored value first. The who-line, the deck
  // facts and the report link are never cut.
  const order = [
    'stored',
    'proposedHtml',
    'diff',
    'currentText',
    'proposedText',
    'described',
    'why',
  ]
  for (const key of order as Cuttable[]) {
    if (body.length <= MAX_BODY) break
    const excess = body.length - MAX_BODY
    // The margin covers the marker and a longer fence.
    cuts[key] = Math.max(0, lengths[key] - excess - 200)
    body = build(facts, t, cuts)
  }
  return { title: titleOf(facts, t), body }
}
