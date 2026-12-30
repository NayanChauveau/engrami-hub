import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import type { AuthorDeckSummary } from '../application/author-space'
import type { DeckStats } from '../application/stats'
import { badgeMarkdown, badgePath } from '../domain/badge'
import type { Deck, EditionHistory } from '../domain/model'
import { deckMessages } from '../messages'
import { authorSpacePath, deckPagePath, publishGuidePath } from '../paths'
import { CopyField } from './components/CopyField'
import { DeckIcon } from './components/DeckIcon'
import { Section } from './components/Section'
import { StatusBadge } from './components/StatusBadge'
import { DeckEditions } from './DeckEditions'
import { DeckStatsSection } from './DeckStatsSection'
import { AuthorTagsForm } from './AuthorTagsForm'
import { formatDate, statusLabel } from './format'
import type { RevokeResult, TagResult, TokenResult } from './results'
import type { AuthorTagsInput } from './tag-forms'
import { RepositorySection, type RepositoryLink } from './RepositorySection'
import { TokenPanel, type TokenState } from './TokenPanel'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`
const code = 'rounded-label bg-muted px-1 py-0.5 font-mono text-xs wrap-anywhere'

/** The deck's token as « Publier hors de GitHub » shows it (a revoked token leaves no hash). */
const tokenStateOf = (deck: Deck): TokenState =>
  deck.hasToken ? 'active' : deck.tokenLastUsedAt ? 'revoked' : 'none'

/**
 * One deck of the author (spec 2026-11-26-refonte-ux, « Détail d'un deck »; spec
 * 2026-12-28-trusted-publishing, « Author space »): breadcrumb, icon, name and status (a hidden
 * deck's reason with it). Until a first version is received, the 3-step guide (the repository
 * linked with the publish job's `id-token: write`, or a token outside GitHub; the
 * `ENGRAMI_HUB_URL` variable with the hub's address to copy; the push), then « Dépôt GitHub », the
 * editions with their addresses and versions, and « Publier hors de GitHub » (the token, created on
 * demand). Once a version is in, a short CI reminder takes the guide's place, and the README badge's
 * Markdown is offered to copy (not for a hidden deck, whose badge is neutral).
 */
export function AuthorDeckView({
  locale,
  origin,
  handle,
  deck,
  summary,
  editions,
  stats,
  regenerate,
  revoke,
  tags,
  github,
}: {
  locale: Locale
  /** The hub's public address: `ENGRAMI_HUB_URL` and the editions' addresses. */
  origin: string
  handle: string
  deck: Deck
  summary: AuthorDeckSummary
  editions: readonly EditionHistory[]
  /** The deck's statistics, once a version is received and the deck is not hidden. */
  stats?: DeckStats | null | undefined
  regenerate: (deckId: string) => Promise<TokenResult>
  revoke: (deckId: string) => Promise<RevokeResult>
  /** The author's tags (labels) and how to save them (left out: no tag section). */
  tags?:
    | {
        labels: readonly string[]
        save: (deckId: string, input: AuthorTagsInput) => Promise<TagResult>
      }
    | undefined
  /** The deck's link to its GitHub repository (left out: the App is not configured, no section). */
  github?: RepositoryLink | undefined
}) {
  const messages = deckMessages[locale]
  const t = messages.deck
  const steps = t.guideSteps
  const received = editions.some((edition) => edition.versions.length > 0)
  const guideLink = (
    <p className="text-sm">
      <Link href={publishGuidePath(locale)} className={inlineLink}>
        {t.guideLink}
      </Link>
    </p>
  )
  return (
    <>
      <nav aria-label={t.breadcrumb}>
        <ol className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <li className="shrink-0">
            <Link href={authorSpacePath(locale)} className={`hover:text-brand ${focus}`}>
              {messages.space.title}
            </Link>
          </li>
          <li aria-hidden="true">›</li>
          <li aria-current="page" className="min-w-0 truncate text-foreground">
            {summary.name}
          </li>
        </ol>
      </nav>

      <header className="flex min-w-0 items-center gap-4">
        <DeckIcon icon={summary.icon} name={summary.name} deckId={deck.deckId} size="lg" />
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <h1 className="text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">
            {summary.name}
          </h1>
          {summary.name !== deck.deckId && (
            <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{deck.deckId}</p>
          )}
          <StatusBadge
            status={deck.status}
            label={statusLabel(messages, deck.status, received)}
            reason={deck.hiddenReason}
            reasonLabel={t.hiddenReason}
            testId="deck-status"
          />
        </div>
      </header>
      <p className="max-w-prose text-sm text-muted-foreground">
        {deck.status === 'pending' && !received
          ? t.awaitingFirstVersionHelp
          : t.statusHelp[deck.status]}
      </p>
      {received && deck.status !== 'hidden' && (
        <p>
          <Link
            href={deckPagePath(locale, handle, deck.deckId)}
            className={`text-sm ${inlineLink}`}
            data-testid="deck-page-link"
          >
            {t.viewPage} →
          </Link>
        </p>
      )}

      {!received && (
        <Section id="deck-guide" title={t.guideTitle} className="border border-primary/40">
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">{t.guideIntro}</p>
            <ol className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
              <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed border-border p-4 text-sm">
                <h3 className="font-semibold">1 · {steps.repository.title}</h3>
                <p className="text-muted-foreground">
                  {steps.repository.before} <code className={code}>id-token: write</code>
                  {steps.repository.after}
                </p>
                <p className="flex flex-wrap gap-x-4 gap-y-1">
                  {github && (
                    <a href="#deck-github" className={inlineLink}>
                      {steps.repository.link}
                    </a>
                  )}
                  <a href="#deck-token" className={inlineLink}>
                    {steps.repository.tokenLink}
                  </a>
                </p>
              </li>
              <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed border-border p-4 text-sm">
                <h3 className="font-semibold">2 · {steps.address.title}</h3>
                <p className="text-muted-foreground">
                  {steps.address.before} <code className={code}>ENGRAMI_HUB_URL</code>{' '}
                  {steps.address.after}
                </p>
                <CopyField
                  key={origin}
                  label={steps.address.label}
                  value={origin}
                  testId="hub-url"
                  copy={messages.token.copy}
                  copied={messages.token.copied}
                  failed={messages.token.copyFailed}
                />
              </li>
              <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed border-border p-4 text-sm">
                <h3 className="font-semibold">3 · {steps.push.title}</h3>
                <p className="text-muted-foreground">{steps.push.text}</p>
              </li>
            </ol>
            {guideLink}
          </div>
        </Section>
      )}

      {tags && (
        <Section id="deck-tags" title={t.tagsTitle}>
          <div className="flex flex-col gap-4 text-sm">
            <p className="text-muted-foreground">{t.tagsIntro}</p>
            {tags.labels.length === 0 && (
              <p role="note" className="rounded-lg border border-border bg-muted p-3">
                {t.tagsMissing}
              </p>
            )}
            {/* Not keyed by the tags: the save's refresh brings back what the form already holds,
                and remounting it would drop its « Tags enregistrés. » and the focus. */}
            <AuthorTagsForm
              locale={locale}
              deckId={deck.deckId}
              initial={tags.labels}
              save={tags.save}
            />
          </div>
        </Section>
      )}

      {github && <RepositorySection locale={locale} deckId={deck.deckId} github={github} />}

      {stats && <DeckStatsSection locale={locale} stats={stats} />}

      <DeckEditions
        locale={locale}
        origin={origin}
        handle={handle}
        deckId={deck.deckId}
        editions={editions}
      />

      <Section id="deck-token" title={messages.token.sectionTitle}>
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted-foreground">{messages.token.intro}</p>
          <TokenPanel
            locale={locale}
            deckId={deck.deckId}
            state={tokenStateOf(deck)}
            lastUsed={
              deck.tokenLastUsedAt
                ? t.lastUsed(formatDate(locale, deck.tokenLastUsedAt))
                : t.neverUsed
            }
            verifiedPublish={Boolean(github?.link?.lastVerifiedPublishAt)}
            regenerate={regenerate}
            revoke={revoke}
          />
        </div>
      </Section>

      {received && deck.status !== 'hidden' && (
        <Section id="deck-badge" title={t.badgeTitle}>
          <div className="flex flex-col gap-4 text-sm">
            <p className="text-muted-foreground">{t.badgeIntro}</p>
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element -- The hub's own small SVG; next/image adds nothing. */}
              <img
                src={badgePath(handle, deck.deckId)}
                alt={t.badgePreview}
                data-testid="deck-badge-preview"
              />
            </p>
            <CopyField
              key={origin}
              label={t.badgeLabel}
              value={badgeMarkdown(origin, locale, handle, deck.deckId)}
              testId="deck-badge-markdown"
              copy={t.badgeCopy}
              copied={messages.token.copied}
              failed={messages.token.copyFailed}
            />
          </div>
        </Section>
      )}

      {received && (
        <Section id="deck-ci" title={t.ciTitle}>
          <div className="flex flex-col gap-4 text-sm">
            <p className="text-muted-foreground">{t.ciIntro}</p>
            <dl className="flex flex-col gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="font-medium">
                  {t.ciSecret} <code className={code}>ENGRAMI_TOKEN</code>
                </dt>
                <dd className="text-muted-foreground">{t.ciSecretValue}</dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="font-medium">
                  {t.ciVariable} <code className={code}>ENGRAMI_HUB_URL</code>
                </dt>
                <dd>
                  <code className="font-mono break-all">{origin}</code>
                </dd>
              </div>
            </dl>
            <p className="text-muted-foreground">{t.ciOutro}</p>
            {guideLink}
          </div>
        </Section>
      )}
    </>
  )
}
