// Default of the `@slot/ErrorFrame` slot: the frame of the error page (src/app/(frontend)/[locale]/
// error.tsx), a client component: a site's own (src/site/slots/ErrorFrame.tsx, exporting an
// `ErrorFrame` that takes the same props) must render in the browser too, without a server read.
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

export interface ErrorFrameProps {
  locale: Locale
  /** The error's own content: its title, its text, « Réessayer ». */
  children: ReactNode
}

export function ErrorFrame({ children }: ErrorFrameProps) {
  return <main className="state-screen">{children}</main>
}
