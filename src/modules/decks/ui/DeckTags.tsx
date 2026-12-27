'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import Link from 'next/link'
import { useId, useState, useTransition } from 'react'
import { useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import type { DeckPageTags } from '../application/tags'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { authorDeckPath } from '../paths'
import { Section } from './components/Section'
import type { ActionError, ProposeTagResult, TagResult } from './results'
import { tagErrorText } from './tag-errors'
import { isTagError, proposeTagSchema, type ProposeTagInput } from './tag-forms'

/** What the deck page's tag forms call (server actions in the site). */
export interface DeckTagActions {
  propose: (handle: string, deckId: string, input: ProposeTagInput) => Promise<ProposeTagResult>
  withdraw: (handle: string, deckId: string, slug: string) => Promise<TagResult>
  accept: (deckId: string, slug: string) => Promise<TagResult>
  reject: (deckId: string, slug: string, block: boolean) => Promise<TagResult>
  remove: (deckId: string, slug: string, block: boolean) => Promise<TagResult>
}

export interface DeckTagsProps {
  tags: DeckPageTags
  actions: DeckTagActions
}

const row =
  'flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0'

/**
 * One tag action at a time: it shows as pending (every button of the section waits), then its
 * result, said in the section's live region or as an error. The action refreshes the page itself,
 * which brings the new tags; nothing is shown before the server answered.
 */
function useTagAction(locale: Locale) {
  const [busy, start] = useTransition()
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = (
    action: () => Promise<TagResult | ProposeTagResult>,
    done: string,
    refused: (error: ActionError) => string = (code) => tagErrorText(locale, code),
  ) => {
    start(async () => {
      setSaid(null)
      setError(null)
      try {
        const result = await action()
        if (result.ok) setSaid(done)
        else setError(refused(result.error))
      } catch {
        setError(tagErrorText(locale, 'unexpected'))
      }
    })
  }
  return { busy, said, error, run }
}

/**
 * The deck's tags on its page, for those who can act on them (spec 2026-12-25, « Who can do
 * what »): its author removes a shown tag (« Retirer », « Retirer et bloquer ») and accepts or
 * rejects the community's proposals; a follower suggests a tag, sees their pending suggestions and
 * withdraws one; a signed-in reader is told to follow the deck first. Signed out: nothing here (the
 * header lists the tags).
 */
export function DeckTags({
  locale,
  handle,
  deckId,
  tags,
  actions,
}: {
  locale: Locale
  handle: string
  deckId: string
} & DeckTagsProps) {
  const t = catalogueMessages[locale].tags
  const { viewer } = tags
  if (viewer.role === 'visitor') return null
  return (
    <Section id="deck-tags" title={t.title}>
      {viewer.role === 'author' ? (
        <AuthorTags
          locale={locale}
          deckId={deckId}
          shown={tags.shown}
          proposals={viewer.proposals}
          actions={actions}
        />
      ) : viewer.role === 'follower' ? (
        <FollowerTags
          locale={locale}
          handle={handle}
          deckId={deckId}
          mine={viewer.mine}
          room={viewer.room}
          actions={actions}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t.followFirst}</p>
      )}
    </Section>
  )
}

function AuthorTags({
  locale,
  deckId,
  shown,
  proposals,
  actions,
}: {
  locale: Locale
  deckId: string
  shown: DeckPageTags['shown']
  proposals: Extract<DeckPageTags['viewer'], { role: 'author' }>['proposals']
  actions: DeckTagActions
}) {
  const t = catalogueMessages[locale].tags
  const { busy, said, error, run } = useTagAction(locale)
  // The last author tag stays: the use case refuses it with `invalid_tags`.
  const removeRefused = (code: ActionError) =>
    tagErrorText(locale, code === 'invalid_tags' ? 'last_author_tag' : code)
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">{t.shownTitle}</h3>
        {shown.length === 0 ? (
          <p className="text-muted-foreground">{t.none}</p>
        ) : (
          <ul>
            {shown.map((tag) => (
              <li key={tag.slug} className={row}>
                <span className="min-w-0 wrap-anywhere">
                  {tag.label}
                  {tag.source === 'community' ? (
                    <span className="text-muted-foreground"> · {t.community}</span>
                  ) : null}
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={busy}
                    aria-label={t.actionLabel(t.remove, tag.label)}
                    onClick={() => {
                      run(() => actions.remove(deckId, tag.slug, false), t.removed, removeRefused)
                    }}
                  >
                    {t.remove}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="lg"
                    disabled={busy}
                    aria-label={t.actionLabel(t.removeBlock, tag.label)}
                    onClick={() => {
                      run(
                        () => actions.remove(deckId, tag.slug, true),
                        t.removedBlocked,
                        removeRefused,
                      )
                    }}
                  >
                    {t.removeBlock}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p>
          <Link
            href={authorDeckPath(locale, deckId)}
            className="font-medium text-brand underline-offset-2 hover:underline"
          >
            {t.editOwn}
          </Link>
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">{t.authorTitle}</h3>
        {proposals.length === 0 ? (
          <p className="text-muted-foreground">{t.noProposals}</p>
        ) : (
          <ul>
            {proposals.map((tag) => (
              <li key={tag.slug} className={row}>
                <span className="min-w-0 wrap-anywhere">
                  {tag.label}
                  <span className="text-muted-foreground"> · {t.proposers(tag.proposers)}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="lg"
                    disabled={busy}
                    aria-label={t.actionLabel(t.accept, tag.label)}
                    onClick={() => {
                      run(() => actions.accept(deckId, tag.slug), t.accepted)
                    }}
                  >
                    {t.accept}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={busy}
                    aria-label={t.actionLabel(t.reject, tag.label)}
                    onClick={() => {
                      run(() => actions.reject(deckId, tag.slug, false), t.rejected)
                    }}
                  >
                    {t.reject}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="lg"
                    disabled={busy}
                    aria-label={t.actionLabel(t.rejectBlock, tag.label)}
                    onClick={() => {
                      run(() => actions.reject(deckId, tag.slug, true), t.rejectedBlocked)
                    }}
                  >
                    {t.rejectBlock}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p role="status" className="empty:hidden">
        {said}
      </p>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  )
}

function FollowerTags({
  locale,
  handle,
  deckId,
  mine,
  room,
  actions,
}: {
  locale: Locale
  handle: string
  deckId: string
  mine: Extract<DeckPageTags['viewer'], { role: 'follower' }>['mine']
  room: boolean
  actions: DeckTagActions
}) {
  const t = catalogueMessages[locale].tags
  const id = useId()
  const { busy, said, error, run } = useTagAction(locale)
  const [proposed, setProposed] = useState<string | null>(null)
  const form = useForm<ProposeTagInput>({
    resolver: zodResolver(proposeTagSchema),
    defaultValues: { label: '' },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState
  const labelError = errors.label?.message
  const submit = form.handleSubmit(async (input) => {
    setProposed(null)
    try {
      const result = await actions.propose(handle, deckId, input)
      if (result.ok) {
        form.reset()
        setProposed(result.outcome === 'shown' ? t.proposedShown : t.proposedPending)
      } else
        form.setError('label', { type: 'server', message: result.error }, { shouldFocus: true })
    } catch {
      form.setError('label', { type: 'server', message: 'unexpected' }, { shouldFocus: true })
    }
  })
  return (
    <div className="flex flex-col gap-4 text-sm">
      {room ? (
        <form className="flex flex-col gap-3" noValidate onSubmit={(event) => void submit(event)}>
          <h3 className="font-semibold">{t.suggestTitle}</h3>
          <TextField
            id={`${id}-label`}
            autoComplete="off"
            maxLength={40}
            label={t.suggestLabel}
            description={t.suggestHint}
            {...(labelError
              ? {
                  error: tagErrorText(
                    locale,
                    isTagError(labelError) ? labelError : (labelError as ActionError),
                  ),
                }
              : {})}
            {...form.register('label')}
          />
          <div>
            <Button size="lg" type="submit" disabled={isSubmitting || busy}>
              {isSubmitting ? deckMessages[locale].common.busy : t.suggestSubmit}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-muted-foreground">{t.full}</p>
      )}
      <p role="status" className="empty:hidden">
        {proposed ?? said}
      </p>
      {mine.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold">{t.mine}</h3>
          <ul>
            {mine.map((tag) => (
              <li key={tag.slug} className={row}>
                <span className="min-w-0 wrap-anywhere">{tag.label}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  disabled={busy || isSubmitting}
                  aria-label={t.withdrawLabel(tag.label)}
                  onClick={() => {
                    setProposed(null)
                    run(() => actions.withdraw(handle, deckId, tag.slug), t.withdrawn)
                  }}
                >
                  {t.withdraw}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  )
}
