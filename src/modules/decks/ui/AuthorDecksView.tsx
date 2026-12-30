import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import type { AuthorDeckSummary } from '../application/author-space'
import { deckMessages } from '../messages'
import { authorDeckPath } from '../paths'
import { DeckIcon } from './components/DeckIcon'
import { Section } from './components/Section'
import { StatusBadge } from './components/StatusBadge'
import type { HandleInput } from './account-forms'
import { HandleForm } from './HandleForm'
import { NewDeckDialog } from './NewDeckDialog'
import { statusLabel, versionLabel } from './format'
import type { CreateDeckResult, HandleResult } from './results'
import type { NewDeckInput } from './tag-forms'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** A small line of parts, « · » between them for the eye, a comma for assistive technologies. */
function Parts({ parts }: { parts: readonly string[] }) {
  return parts.map((part, index) => (
    <span key={`${String(index)}-${part}`}>
      {index > 0 && (
        <>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
        </>
      )}
      {part}
    </span>
  ))
}

/**
 * « Espace auteur » (spec 2026-11-26-refonte-ux): the handle to choose first; then the author's decks
 * (icon or initial, name, identifier, editions, last version, status pill with a hidden deck's
 * reason, and « Source non vérifiée » when the latest version was not published verified from
 * GitHub), and « + Nouveau deck », which opens its dialog.
 */
export function AuthorDecksView({
  locale,
  handle,
  decks,
  chooseHandle,
  createDeck,
  verification = false,
}: {
  locale: Locale
  /** The author's handle, or null before it is chosen. */
  handle: string | null
  decks: readonly AuthorDeckSummary[]
  chooseHandle: (input: HandleInput) => Promise<HandleResult>
  createDeck: (input: NewDeckInput) => Promise<CreateDeckResult>
  /** Whether to mark unverified decks (the GitHub App is configured: verifying is possible). */
  verification?: boolean | undefined
}) {
  const messages = deckMessages[locale]
  const t = messages.space
  return (
    <>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t.title}</h1>
        {handle && <NewDeckDialog locale={locale} create={createDeck} />}
      </header>
      <p className="max-w-prose text-sm text-muted-foreground">{t.intro}</p>
      {handle ? (
        <>
          <p className="text-sm wrap-anywhere">
            {t.handleIs} <strong className="font-semibold">{handle}</strong>
          </p>
          <Section id="decks-list" title={t.decksTitle}>
            {decks.length ? (
              <ul className="-my-1 flex flex-col divide-y divide-border">
                {decks.map((summary) => {
                  const { deck } = summary
                  const meta = [
                    deck.deckId,
                    ...(summary.editions.length ? [summary.editions.join(', ')] : []),
                    summary.version
                      ? t.lastVersion(versionLabel(locale, summary.version))
                      : t.noVersion,
                  ]
                  return (
                    <li key={deck.id} className="flex min-w-0 flex-wrap items-center gap-3 py-3">
                      <DeckIcon icon={summary.icon} name={summary.name} deckId={deck.deckId} />
                      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                        <Link
                          href={authorDeckPath(locale, deck.deckId)}
                          className={`font-semibold wrap-anywhere hover:text-brand ${focus}`}
                        >
                          {summary.name}
                        </Link>
                        <p className="text-xs wrap-anywhere text-muted-foreground">
                          <Parts parts={meta} />
                        </p>
                      </div>
                      {/* Under the name on a phone, at the end of the row on a wider screen. */}
                      <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 pl-13 sm:ml-auto sm:max-w-[45%] sm:basis-auto sm:justify-end sm:pl-0">
                        <Status locale={locale} summary={summary} />
                        {verification && summary.unverified && (
                          <span
                            className="min-w-0 rounded-label bg-muted px-2 py-0.5 text-xs wrap-anywhere text-muted-foreground"
                            data-testid="deck-unverified"
                          >
                            {t.unverified}
                          </span>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t.noDecks}</p>
            )}
          </Section>
        </>
      ) : (
        <Section id="decks-handle" title={t.handleTitle}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">{t.handleIntro}</p>
            <HandleForm locale={locale} choose={chooseHandle} />
          </div>
        </Section>
      )}
    </>
  )
}

function Status({ locale, summary }: { locale: Locale; summary: AuthorDeckSummary }) {
  const messages = deckMessages[locale]
  const { status, hiddenReason } = summary.deck
  return (
    <StatusBadge
      status={status}
      label={statusLabel(messages, status, summary.version !== null)}
      reason={hiddenReason}
      reasonLabel={messages.deck.hiddenReason}
    />
  )
}
