import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import { buttonVariants } from '@ds/primitives/button'
import type { RatingsPage, RatingView } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { formatAverage, formatDate } from './format'
import type { HandleInput } from './account-forms'
import type { AnswerInput, RatingInput, ReportInput } from './rating-forms'
import { HandleForm } from './HandleForm'
import { RatingAnswerForm } from './RatingAnswerForm'
import { OwnRating, RatingForm } from './RatingForm'
import { RatingReportForm } from './RatingReportForm'
import { RatingStars } from './RatingStars'
import type { HandleResult, RatingResult } from './results'
import { Section } from './components/Section'

export interface RatingActions {
  save: (subject: number, input: RatingInput) => Promise<RatingResult>
  remove: (rating: number) => Promise<RatingResult>
  answer: (rating: number, input: AnswerInput) => Promise<RatingResult>
  removeAnswer: (rating: number) => Promise<RatingResult>
  report: (rating: number, input: ReportInput) => Promise<RatingResult>
}

export interface RatingsProps {
  page: RatingsPage
  signInHref: string
  /** The deck page with its edition, for « Avis plus anciens » links (`&avis=N#avis`). */
  pageHref: string
  actions: RatingActions
  chooseHandle: (input: HandleInput) => Promise<HandleResult>
}

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const pageLink = `inline-flex min-h-9 items-center font-medium text-brand underline-offset-2 hover:underline ${focus}`

function Item({
  locale,
  deckHandle,
  item,
  actions,
}: {
  locale: Locale
  deckHandle: string
  item: RatingView
  actions: RatingActions
}) {
  const t = catalogueMessages[locale].ratings
  return (
    <li>
      <article aria-label={item.handle} className="flex flex-col gap-2 py-4">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {item.deleted ? (
            <span>
              <span className="font-semibold text-muted-foreground wrap-anywhere">
                {item.handle}
              </span>{' '}
              <span className="text-muted-foreground">({t.deleted})</span>
            </span>
          ) : (
            <strong className="font-semibold wrap-anywhere">{item.handle}</strong>
          )}
          <RatingStars locale={locale} stars={item.stars} />
          <span className="text-muted-foreground">{formatDate(locale, item.createdAt)}</span>
        </p>
        {item.body && <p className="text-sm whitespace-pre-line wrap-anywhere">{item.body}</p>}
        {item.answer && (
          <div className="ml-3 flex flex-col gap-1 border-l-2 border-border pl-3 text-sm">
            <p className="font-medium">
              {item.answer.ownerGone ? (
                <>
                  <span className="text-muted-foreground">{t.answerBy(deckHandle)}</span>{' '}
                  <span className="text-muted-foreground">({t.deleted})</span>
                </>
              ) : (
                t.answerBy(deckHandle)
              )}
              <span className="font-normal text-muted-foreground">
                {' · '}
                {formatDate(locale, item.answer.at)}
              </span>
            </p>
            <p className="whitespace-pre-line wrap-anywhere">{item.answer.text}</p>
          </div>
        )}
        {item.canAnswer && (
          <RatingAnswerForm
            locale={locale}
            rating={item.id}
            current={item.answer?.text ?? null}
            answer={actions.answer}
            removeAnswer={actions.removeAnswer}
          />
        )}
        {item.canReport || item.reported ? (
          <RatingReportForm
            locale={locale}
            rating={item.id}
            handle={item.handle}
            reported={item.reported}
            report={actions.report}
          />
        ) : null}
      </article>
    </li>
  )
}

/**
 * « Avis » on a deck page: the average, the visitor's own rating or the form (or why they may not
 * write), the ratings of others newest first, and paging links. Text is plain text, line breaks
 * kept; nothing here is HTML or Markdown.
 */
export function RatingsSection({
  locale,
  deckHandle,
  page,
  signInHref,
  pageHref,
  actions,
  chooseHandle,
}: { locale: Locale; deckHandle: string } & RatingsProps) {
  const t = catalogueMessages[locale].ratings
  const { own, permission } = page
  return (
    <Section id="avis" title={t.title}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          {page.summary.count > 0
            ? t.summary(formatAverage(locale, page.summary.average), page.summary.count)
            : t.none}
        </p>

        {own ? (
          <OwnRating
            locale={locale}
            subject={page.subject}
            rating={own}
            canEdit={permission === 'ok'}
            save={actions.save}
            remove={actions.remove}
          />
        ) : permission === 'ok' ? (
          <RatingForm locale={locale} subject={page.subject} save={actions.save} />
        ) : permission === 'signed_out' ? (
          <p className="flex flex-wrap items-center gap-3 text-sm">
            {t.signIn}
            <Link href={signInHref} className={buttonVariants({ variant: 'outline' })}>
              {t.signInLink}
            </Link>
          </p>
        ) : permission === 'not_following' ? (
          <p className="text-sm text-muted-foreground">{t.followFirst}</p>
        ) : permission === 'own_subject' ? (
          <p className="text-sm text-muted-foreground">{t.ownDeck}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm">{t.handleFirst}</p>
            <HandleForm locale={locale} choose={chooseHandle} />
          </div>
        )}

        {page.items.length > 0 && (
          <ol className="divide-y divide-border">
            {page.items.map((item) => (
              <Item
                key={item.id}
                locale={locale}
                deckHandle={deckHandle}
                item={item}
                actions={actions}
              />
            ))}
          </ol>
        )}

        {page.pageCount > 1 && (
          <nav aria-label={t.pages} className="flex flex-wrap justify-between gap-3 text-sm">
            {page.page > 1 ? (
              <Link href={`${pageHref}&avis=${page.page - 1}#avis`} className={pageLink}>
                {t.newer}
              </Link>
            ) : (
              <span />
            )}
            {page.page < page.pageCount && (
              <Link href={`${pageHref}&avis=${page.page + 1}#avis`} className={pageLink}>
                {t.older}
              </Link>
            )}
          </nav>
        )}
      </div>
    </Section>
  )
}
