import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import { buttonVariants } from '@ds/primitives/button'
import type { DeckPageResult } from '../application/catalogue'
import { catalogueMessages } from '../catalogue-messages'
import { truncateDescription } from '../domain/markdown'
import { commitURL, repositoryURL, shortCommit } from '../domain/trusted-publishing'
import { cataloguePath, deckPagePath, tagPath } from '../paths'
import { CopyField } from './components/CopyField'
import { DeckTags, type DeckTagsProps } from './DeckTags'
import { DeckIcon } from './components/DeckIcon'
import { FollowButton, type FollowStatus } from './FollowButton'
import { journeyEvent } from './journey'
import { Section } from './components/Section'
import { formatDate, languageAutonym, languageName, relativeTime, versionLabels } from './format'
import { Markdown } from './Markdown'
import { PreviewCarousel } from './PreviewCarousel'
import { RatingsSection, type RatingsProps } from './RatingsSection'
import { issuesURL, websiteURL } from './source-links'
import { DeckReportForm } from './DeckReportForm'
import type { DeckReportFormInput } from './deck-report-forms'
import type { DeckReportResult } from './results'

export { issuesURL, websiteURL }

/** The Anki add-on « Engrami » on AnkiWeb (install code 33416300). */
export const ADDON_URL = 'https://ankiweb.net/shared/info/33416300'

type Found = Extract<DeckPageResult, { kind: 'found' }>

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const tab = `inline-flex min-h-11 max-w-full items-center rounded-lg border px-4 text-sm font-medium wrap-anywhere transition ${focus}`
// The edition shown: outlined in the accent, so « Suivre dans Anki » stays the one filled action.
const tabOn = `${tab} border-primary bg-accent font-semibold text-brand`
const tabOff = `${tab} border-border bg-background text-foreground hover:bg-muted`
// The deck's tags under its title: small labels (links to their pages), not buttons.
const tagLabel = `inline-flex min-h-8 max-w-full items-center rounded-label border border-border bg-background px-3 text-sm font-medium wrap-anywhere text-foreground transition hover:text-brand ${focus}`
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`
// Links of the author's description: inline, not the site's editorial `.text-link`.
const prose =
  'flex flex-col gap-3 text-sm leading-relaxed wrap-anywhere [&_a]:inline [&_a]:border-0 [&_a]:p-0 [&_a]:text-sm [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 [&_h3]:font-semibold [&_h4]:font-semibold [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3'

/** What an outbound link to a deck author's page carries: no ranking credit, no opener. */
const EXTERNAL_REL = 'nofollow ugc noopener noreferrer'

/** A verified source's mark: a check drawn for the eye, the words for assistive technology. */
function Check({ label, visible }: { label: string; visible: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="text-brand">
        ✓
      </span>{' '}
      <span className={visible ? undefined : 'sr-only'}>{label}</span>
    </>
  )
}

/**
 * A deck's public page from the use case result (spec 2026-11-26-refonte-ux, « Page d'un deck »):
 * breadcrumb, header (icon, name, author, licence, last update), then « Suivre ce deck dans Anki »
 * (a tab per edition, « Suivre dans Anki » for the edition shown, then « Ou ajouter à la main »: its
 * address to copy, the manual steps, the add-on) and « En bref » in the side column, the
 * preview carousel, the description and the version history in the main one. On a phone the
 * side column comes first, right under the header. `now` dates the « mis à jour il y a … ».
 */
export function DeckView({
  locale,
  page,
  now,
  follow,
  ratings,
  tags,
  report,
  suggest,
}: {
  locale: Locale
  page: Found
  now: Date
  /** « Suivre dans Anki » for the edition shown (left out: the address only). */
  follow?: FollowStatus | undefined
  /** The « Avis » section (left out: none). */
  ratings?: RatingsProps | undefined
  /** The deck's tags (links to their pages) and what the visitor may do with them. */
  tags?: DeckTagsProps | undefined
  /** « Signaler ce deck », for a published deck (left out: none). */
  report?: ((deck: number, input: DeckReportFormInput) => Promise<DeckReportResult>) | undefined
  /** « Suggérer une correction », for a published deck with a working link (left out: none). */
  suggest?: { href: string } | undefined
}) {
  const t = catalogueMessages[locale].deck
  const shown = page.edition
  const name = shown.name || page.deckId
  const pagePath = deckPagePath(locale, page.handle, page.deckId)
  const updatedAt = new Date(
    Math.max(...page.editions.map((edition) => edition.receivedAt.getTime())),
  )
  const updated = t.updated(relativeTime(locale, updatedAt, now) ?? t.justNow)
  // A description is "short Markdown": a very long one is cut before it is parsed.
  const description = shown.description ? truncateDescription(shown.description) : null
  const languages = shown.languages.map((code) => languageName(locale, code)).join(', ')
  // The source recorded on the latest version shown (a later unlink does not rewrite it).
  const source = shown.source
  const website = websiteURL(shown.homepage)
  const issues = issuesURL(source)
  const count = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB')
  const historyLabels = versionLabels(
    locale,
    shown.versions.map((version) => version.version),
  )
  const notes = Array.from({ length: shown.previews }, (_, i) => ({
    front: page.preview(i, 'front'),
    back: page.preview(i, 'back'),
    script: page.scripts[i] ?? false,
  }))

  return (
    <div className="mx-auto flex w-full max-w-page flex-col gap-6 px-6 py-8 sm:py-12">
      <nav aria-label={t.breadcrumb}>
        <ol className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <li className="shrink-0">
            <Link href={cataloguePath(locale)} className={`hover:text-brand ${focus}`}>
              {t.catalogueCrumb}
            </Link>
          </li>
          <li aria-hidden="true">›</li>
          <li aria-current="page" className="min-w-0 truncate text-foreground">
            {name}
          </li>
        </ol>
      </nav>

      <header className="flex min-w-0 items-center gap-4">
        <DeckIcon icon={page.icon} name={name} deckId={page.deckId} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">{name}</h1>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {t.by}{' '}
            {page.authorDeleted ? (
              <>
                <strong className="font-semibold text-muted-foreground">{page.handle}</strong>{' '}
                <span>{`(${catalogueMessages[locale].ratings.deleted})`}</span>
              </>
            ) : (
              <strong className="font-semibold text-foreground">{page.handle}</strong>
            )}
            {shown.license ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, </span>
                <span>{shown.license}</span>
              </>
            ) : null}
            <span aria-hidden="true"> · </span>
            <span className="sr-only">, </span>
            <span>{updated}</span>
            {page.followers >= 1 ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, </span>
                <span>{t.followers(page.followers)}</span>
              </>
            ) : null}
          </p>
        </div>
      </header>

      {tags && tags.tags.shown.length > 0 ? (
        <ul
          aria-label={catalogueMessages[locale].tags.listLabel}
          className="-mt-2 flex min-w-0 flex-wrap gap-2"
        >
          {tags.tags.shown.map((tag) => (
            <li key={tag.slug} className="max-w-full">
              <Link href={tagPath(locale, tag.slug)} className={tagLabel}>
                {tag.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {page.status === 'pending' && (
        <p role="note" className="rounded-lg border border-border bg-muted p-4 text-sm">
          {t.pending}
        </p>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
        {/* First in the page (right under the header on a phone), drawn on the right on a wide
            screen. */}
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-1">
          <Section id="deck-follow" title={t.followTitle} className="border border-primary/40">
            <div className="flex flex-col gap-3">
              <nav aria-label={t.editionsTitle}>
                <ul className="flex flex-wrap gap-2">
                  {page.editions.map((edition) => (
                    <li key={edition.code} className="max-w-full">
                      <Link
                        href={`${pagePath}?edition=${encodeURIComponent(edition.code)}`}
                        aria-current={edition.code === shown.code ? 'page' : undefined}
                        className={edition.code === shown.code ? tabOn : tabOff}
                        scroll={false}
                      >
                        {languageAutonym(edition.code)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              {follow && (
                <FollowButton
                  key={`follow-${shown.code}`}
                  locale={locale}
                  address={page.address(shown.code)}
                  status={follow}
                />
              )}
              <details className="group rounded-lg border border-border">
                <summary
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium ${focus}`}
                >
                  {t.addByHand}
                </summary>
                <div className="flex flex-col gap-3 border-t border-border p-3">
                  <CopyField
                    key={shown.code}
                    label={t.address(languageName(locale, shown.code))}
                    value={page.address(shown.code)}
                    testId={`address-${shown.code}`}
                    copy={t.copy}
                    copied={t.copied}
                    failed={t.copyFailed}
                  />
                  <p className="text-sm text-muted-foreground">{t.followHow}</p>
                  <p className="text-sm">
                    <a
                      href={ADDON_URL}
                      data-umami-event={journeyEvent.addonOpened}
                      className={inlineLink}
                    >
                      {t.installAddon} <span aria-hidden="true">→</span>
                    </a>
                  </p>
                </div>
              </details>
            </div>
          </Section>

          <Section id="deck-facts" title={t.facts}>
            <dl className="text-sm">
              {[
                [t.notes, count.format(shown.notes)],
                [t.languages, languages || t.none],
                [t.license, shown.license || t.none],
              ].map(([term, value]) => (
                <div
                  key={term}
                  className="flex justify-between gap-4 border-b border-border py-2 last:border-0"
                >
                  <dt className="shrink-0">{term}</dt>
                  <dd className="min-w-0 text-right wrap-anywhere text-muted-foreground">
                    {value}
                  </dd>
                </div>
              ))}
              {source ? (
                <div className="flex justify-between gap-4 border-b border-border py-2 last:border-0">
                  <dt className="shrink-0">
                    <Check label={t.verifiedSource} visible />
                  </dt>
                  <dd className="min-w-0 text-right wrap-anywhere">
                    {source.private ? (
                      <span className="text-muted-foreground">{t.privateRepository}</span>
                    ) : (
                      <>
                        <a href={repositoryURL(source)} className={inlineLink} rel={EXTERNAL_REL}>
                          {source.repository} <span aria-hidden="true">↗</span>
                        </a>
                        <br />
                        <a href={commitURL(source)} className={inlineLink} rel={EXTERNAL_REL}>
                          {t.commit(shortCommit(source.sha))} <span aria-hidden="true">↗</span>
                        </a>
                      </>
                    )}
                    {issues ? (
                      <>
                        <br />
                        <a href={issues} className={inlineLink} rel={EXTERNAL_REL}>
                          {t.reportError} <span aria-hidden="true">↗</span>
                        </a>
                      </>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              {website ? (
                <div className="flex justify-between gap-4 py-2">
                  <dt className="shrink-0">{t.website}</dt>
                  <dd className="min-w-0 text-right wrap-anywhere">
                    <a href={website.href} className={inlineLink} rel={EXTERNAL_REL}>
                      {website.hostname} <span aria-hidden="true">↗</span>
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
            {report && (
              <div className="mt-3 border-t border-border pt-3">
                <DeckReportForm locale={locale} deck={page.id} report={report} />
              </div>
            )}
          </Section>

          {tags && (
            <DeckTags
              locale={locale}
              handle={page.handle}
              deckId={page.deckId}
              tags={tags.tags}
              actions={tags.actions}
            />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-1">
          <Section id="deck-preview" title={t.previewTitle}>
            {notes.length > 0 ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{t.previewIntro}</p>
                <PreviewCarousel
                  key={`${shown.code}-${shown.version}`}
                  locale={locale}
                  notes={notes}
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t.noPreview}</p>
            )}
            {suggest && (
              <div className="mt-4 flex flex-col items-start gap-2 border-t border-border pt-4">
                <p className="text-sm text-muted-foreground">{t.suggestFixHint}</p>
                <Link
                  href={suggest.href}
                  className={buttonVariants({ variant: 'outline', size: 'lg' })}
                >
                  {t.suggestFix}
                </Link>
              </div>
            )}
          </Section>

          {description && (
            <Section id="deck-description" title={t.description}>
              <div className={prose}>
                <Markdown source={description.text} headingLevel={3} />
                {description.truncated && (
                  <p className="text-muted-foreground">… {t.descriptionTruncated}</p>
                )}
              </div>
            </Section>
          )}

          {ratings && <RatingsSection locale={locale} deckHandle={page.handle} {...ratings} />}

          <Section id="deck-history" title={t.historyTitle}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">
                  {t.historyCaption(languageName(locale, shown.code))}
                </caption>
                <thead className="text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t.receivedAt}
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t.version}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      {t.notes}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.versions.map((version, index) => (
                    <tr key={version.version} className="border-b border-border last:border-0">
                      <td className="py-2 pr-4">{formatDate(locale, version.receivedAt)}</td>
                      <td className="py-2 pr-4">
                        <span className="break-all" title={version.version}>
                          {historyLabels[index]}
                        </span>
                        {version.source ? (
                          <span className="ml-2 whitespace-nowrap text-muted-foreground">
                            <Check label={t.verifiedSource} visible={false} />{' '}
                            {version.source.private ? (
                              <span>{t.privateRepository}</span>
                            ) : (
                              <a
                                href={commitURL(version.source)}
                                className={inlineLink}
                                rel={EXTERNAL_REL}
                              >
                                <code>{shortCommit(version.source.sha)}</code>
                              </a>
                            )}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 text-right">{count.format(version.notes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      </div>
    </div>
  )
}
