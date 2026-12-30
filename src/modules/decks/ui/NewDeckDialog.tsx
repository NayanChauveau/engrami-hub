'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Dialog, DialogContent, DialogTrigger } from '@ds/primitives/dialog'
import { Notice } from '@ds/primitives/feedback/Notice'
import { deckMessages } from '../messages'
import { authorDeckPath } from '../paths'
import { NewDeckForm } from './NewDeckForm'
import type { CreateDeckResult } from './results'
import type { NewDeckInput } from './tag-forms'
import type { SuggestTags } from './TagInput'

/**
 * « + Nouveau deck » (spec 2026-11-30-pre-launch-ux-review, point 11): a dialog with the form, then,
 * in the same dialog, that the deck is created and the way to its page, where its repository is
 * linked (no token is shown: one is created there on demand). Opened again, it starts from an
 * empty form.
 */
export function NewDeckDialog({
  locale,
  create,
  suggest,
}: {
  locale: Locale
  create: (input: NewDeckInput) => Promise<CreateDeckResult>
  /** The tag field's suggestions (the hub's endpoint by default). */
  suggest?: SuggestTags
}) {
  const messages = deckMessages[locale]
  const t = messages.space
  const [open, setOpen] = useState(false)
  const [created, setCreated] = useState<string | null>(null)
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) setCreated(null)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button size="lg" type="button" />}>{t.newDeck}</DialogTrigger>
      {created ? (
        <DialogContent title={t.createdTitle} closeLabel={messages.token.close}>
          <Notice>{t.created(created)}</Notice>
          <p className="text-sm">
            <Link href={authorDeckPath(locale, created)} className="text-link">
              {t.openDeck}
            </Link>
          </p>
        </DialogContent>
      ) : (
        <DialogContent
          title={t.newTitle}
          description={t.newIntro}
          closeLabel={messages.token.close}
        >
          <NewDeckForm
            locale={locale}
            create={create}
            {...(suggest ? { suggest } : {})}
            onCreated={(deckId) => {
              // Closed while the server was answering: open again to say where the deck is.
              setCreated(deckId)
              setOpen(true)
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}
