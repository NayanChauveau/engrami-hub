'use client'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { catalogueMessages } from '../catalogue-messages'
import { PreviewFrame } from './PreviewFrame'

const SIDES = ['front', 'back'] as const
// Round pill buttons, 40 px (a comfortable touch target).
const arrow = 'size-11'

/**
 * The preview's carousel: one note at a time, its front and back side by side (stacked on a
 * phone), previous and next buttons that go round, and the position announced politely (« Note 2
 * sur 5 »). It only chooses which note's pair of frames is mounted: each frame is the hub's
 * isolated preview document (`/preview/…`, see preview-route.ts), in a sandbox without
 * same-origin, so the author's card never reaches the site or its cookies.
 */
export function PreviewCarousel({
  locale,
  notes,
}: {
  locale: Locale
  /** The preview routes of each note, front and back. */
  notes: readonly { front: string; back: string; script: boolean }[]
}) {
  const t = catalogueMessages[locale].deck
  const [index, setIndex] = useState(0)
  const count = notes.length
  const note = notes[index]
  if (!note) return null
  const go = (step: number) => {
    setIndex((current) => (current + step + count) % count)
  }
  return (
    <div className="flex flex-col gap-4">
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
              {/* The card's document assumes a white page: it keeps one in both themes, framed by a
                  theme-coloured border on the muted mat, and `[color-scheme:light]` keeps the
                  frame's own canvas and backdrop light under `.dark` (the scrollbars inside it
                  follow the card document's scheme). The frame follows the height its document
                  posts (see previewFrameHeight), plus its own border, which the border-box
                  frame would otherwise take out of the document's viewport; the fixed `h-96` is
                  only the fallback until then. */}
              <PreviewFrame
                key={note[side]}
                src={note[side]}
                title={t.frameTitle(index + 1, label)}
              />
            </figure>
          )
        })}
      </div>
      {note.script ? <p className="text-sm text-muted-foreground">{t.scriptNotice}</p> : null}
      {count > 1 ? (
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={arrow}
            onClick={() => {
              go(-1)
            }}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-5" />
            <span className="sr-only">{t.previousNote}</span>
          </Button>
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {t.position(index + 1, count)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={arrow}
            onClick={() => {
              go(1)
            }}
          >
            <ChevronRightIcon aria-hidden="true" className="size-5" />
            <span className="sr-only">{t.nextNote}</span>
          </Button>
        </div>
      ) : null}
    </div>
  )
}
