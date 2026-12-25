// Default of the `@slot/NotFoundFrame` slot: the frame of the 404 page (src/app/(frontend)/[locale]/
// not-found.tsx), as plain as the kit's other screens. A site puts its own header and footer around
// it with src/site/slots/NotFoundFrame.tsx, exporting a `NotFoundFrame` that takes the same props;
// it may be an async server component (it renders on the server).
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

export interface NotFoundFrameProps {
  locale: Locale
  /** The 404's own content: its title, its text, its way back. */
  children: ReactNode
}

export function NotFoundFrame({ children }: NotFoundFrameProps) {
  return <main className="state-screen">{children}</main>
}
