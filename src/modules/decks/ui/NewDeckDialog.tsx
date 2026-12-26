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
import { TokenReveal } from './TokenReveal'

/**
 * « + Nouveau deck » (spec 2026-11-30-revue-ux-ouverture, point 11): a dialog with the form, then,
 * in the same dialog, the new deck's token shown once. Closing it, however it is closed, drops the
 * token; opened again, it starts from an empty form.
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
  const [created, setCreated] = useState<{ deckId: string; token: string } | null>(null)
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) setCreated(null)
  }
  return (
    // The token, once shown, is kept against a click beside the dialog and against Escape.
    <Dialog open={open} onOpenChange={change} dismissible={created === null}>
      <DialogTrigger render={<Button type="button" className="rounded-full" />}>
        {t.newDeck}
      </DialogTrigger>
      {created ? (
        <DialogContent title={messages.token.newTitle} closeLabel={messages.token.close}>
          <Notice>{t.created(created.deckId)}</Notice>
          <TokenReveal
            locale={locale}
            token={created.token}
            onHide={() => {
              change(false)
            }}
          />
          <p className="text-sm">
            <Link href={authorDeckPath(locale, created.deckId)} className="text-link">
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
            onCreated={(deckId, token) => {
              // Closed while the server was answering: open again, the token is shown only here.
              setCreated({ deckId, token })
              setOpen(true)
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}
