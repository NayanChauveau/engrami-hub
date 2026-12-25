'use client'
import type { ReactNode, RefObject } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Dialog, DialogContent } from '@ds/primitives/dialog'
import { deckMessages } from '../messages'
import { TokenReveal } from './TokenReveal'

/** A click or tap beside a token dialog never closes it: the token would be lost for good. */
export const keepOpen = (event: Event) => {
  event.preventDefault()
}

/**
 * A new publish token in a dialog, shown once (spec 2026-11-30-revue-ux-ouverture, point 11): open
 * while `token` is set; a click beside it does nothing (`keepOpen`); Escape, the close button or « J'ai copié le jeton » call `onHide`, which
 * drops the token. `children` follow the token (for example a link to the new deck).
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
      onOpenChange={(open) => {
        if (!open) onHide()
      }}
    >
      {token !== null && (
        <DialogContent
          title={t.newTitle}
          closeLabel={t.close}
          onInteractOutside={keepOpen}
          onCloseAutoFocus={(event) => {
            if (!returnFocus?.current) return
            event.preventDefault()
            returnFocus.current.focus()
          }}
        >
          <TokenReveal locale={locale} token={token} onHide={onHide} />
          {children}
        </DialogContent>
      )}
    </Dialog>
  )
}
