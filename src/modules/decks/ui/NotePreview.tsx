'use client'
import type { Locale } from '@/core/i18n/locales'
import { catalogueMessages } from '../catalogue-messages'
import { PreviewFrame } from './PreviewFrame'

const SIDES = ['front', 'back'] as const

/**
 * The note a learner is correcting, front and back side by side (stacked on a phone), each side the
 * hub's isolated preview document (`/preview/…/note/<guid>/<side>`), framed by PreviewFrame like
 * the deck page's carousel.
 */
export function NotePreview({
  locale,
  src,
}: {
  locale: Locale
  /** The preview route of each side. */
  src: { front: string; back: string }
}) {
  const t = catalogueMessages[locale].deck
  const s = catalogueMessages[locale].suggestFix
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {SIDES.map((side) => {
        const label = side === 'front' ? t.front : t.back
        return (
          <figure
            key={side}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border bg-muted p-2"
          >
            <figcaption className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {label}
            </figcaption>
            <PreviewFrame
              key={src[side]}
              src={src[side]}
              title={side === 'front' ? s.previewFront : s.previewBack}
            />
          </figure>
        )
      })}
    </div>
  )
}
