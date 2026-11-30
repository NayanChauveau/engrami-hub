'use client'
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Dialog, DialogContent } from '@/core/ui/dialog'
import { deckMessages } from '../messages'
import { TokenReveal } from './TokenReveal'

/**
 * A new publish token in a dialog, shown once (spec 2026-11-30-revue-ux-ouverture, point 11): open
 * while `token` is set; Escape, the close button or « J'ai copié le jeton » call `onHide`, which
 * drops the token. `children` follow the token (for example a link to the new deck).
 */
export function TokenDialog({
  locale,
  token,
  onHide,
  children,
}: {
  locale: Locale
  token: string | null
  onHide: () => void
  children?: ReactNode
}) {
  const t = deckMessages[locale].token
  return (
    <Dialog
      open={token !== null}
      onOpenChange={(open) => {
        if (!open) onHide()
      }}
    >
      {token !== null && (
        <DialogContent title={t.newTitle} closeLabel={t.close}>
          <TokenReveal locale={locale} token={token} onHide={onHide} />
          {children}
        </DialogContent>
      )}
    </Dialog>
  )
}
