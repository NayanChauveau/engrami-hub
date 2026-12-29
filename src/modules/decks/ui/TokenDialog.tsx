'use client'
import type { ReactNode, RefObject } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Dialog, DialogContent } from '@ds/primitives/dialog'
import { deckMessages } from '../messages'
import { TokenReveal } from './TokenReveal'

/**
 * A new publish token in a dialog, shown once (spec 2026-11-30-pre-launch-ux-review, point 11): open
 * while `token` is set; neither a click beside it nor Escape closes it (the token would be lost for
 * good); the close button or « J'ai copié le jeton » call `onHide`, which drops the token. `children` follow the token (for example a link to the new deck).
 */
export function TokenDialog({
  locale,
  token,
  onHide,
  returnFocus,
  children,
}: {
  locale: Locale
  token: string | null
  onHide: () => void
  /** Where the focus goes once closed (a dialog with no trigger has nothing to return to). */
  returnFocus?: RefObject<HTMLElement | null>
  children?: ReactNode
}) {
  const t = deckMessages[locale].token
  return (
    <Dialog
      open={token !== null}
      dismissible={false}
      onOpenChange={(open) => {
        if (!open) onHide()
      }}
    >
      {token !== null && (
        <DialogContent
          title={t.newTitle}
          closeLabel={t.close}
          {...(returnFocus ? { finalFocus: returnFocus } : {})}
        >
          <TokenReveal locale={locale} token={token} onHide={onHide} />
          {children}
        </DialogContent>
      )}
    </Dialog>
  )
}
