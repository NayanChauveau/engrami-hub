// Default of the `@slot/NotFoundFrame` slot: the frame of the 404 page (src/app/(frontend)/[locale]/
// not-found.tsx), as plain as the kit's other screens. A site puts its own header and footer around
// it with src/site/slots/NotFoundFrame.tsx, exporting a `NotFoundFrame` that takes the same props;
// it may be an async server component (it renders on the server), and may compose its own page from
// `parts` instead of drawing `children`.
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

/**
 * The 404's parts, for a site's frame that composes its own page (its header, its layout, its
 * link) instead of drawing `children`; the default frame draws `children`.
 */
export interface NotFoundParts {
  siteName: string
  title: string
  text: string
  back: { href: string; label: string }
}

export interface NotFoundFrameProps {
  locale: Locale
  /** The same content in parts, for a frame that composes its own page. */
  parts: NotFoundParts
  /** The 404's own content as the kit draws it: its title, its text, its way back. */
  children: ReactNode
}

export function NotFoundFrame({ children }: NotFoundFrameProps) {
  return <main className="state-screen">{children}</main>
}
