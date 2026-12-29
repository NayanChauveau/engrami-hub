// Default of the `@slot/ErrorFrame` slot: the frame of the error page (src/app/(frontend)/[locale]/
// error.tsx), a client component: a site's own (src/site/slots/ErrorFrame.tsx, exporting an
// `ErrorFrame` that takes the same props) must render in the browser too, without a server read; it
// may compose its own page from `parts` instead of drawing `children`.
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

/**
 * The error page's parts, for a site's frame that composes its own page instead of drawing
 * `children`; the default frame draws `children`.
 */
export interface ErrorParts {
  siteName: string
  title: string
  text: string
  retry: { label: string; onRetry: () => void }
}

export interface ErrorFrameProps {
  locale: Locale
  /** The same content in parts, for a frame that composes its own page. */
  parts: ErrorParts
  /** The error's own content as the kit draws it: its title, its text, « Réessayer ». */
  children: ReactNode
}

export function ErrorFrame({ children }: ErrorFrameProps) {
  return <main className="state-screen">{children}</main>
}
