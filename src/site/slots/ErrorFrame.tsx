import type { ErrorFrameProps } from '@/core/slots/ErrorFrame'
import { SiteFrame } from '@/site/SiteChrome'

/**
 * Engrami's error page frame (`@slot/ErrorFrame`): the site's header and footer around the error.
 * A client component: it cannot read the session, so its header has no account entry.
 */
export function ErrorFrame({ locale, children }: ErrorFrameProps) {
  return (
    <SiteFrame locale={locale} viewer={null}>
      <div className="state-screen">{children}</div>
    </SiteFrame>
  )
}
