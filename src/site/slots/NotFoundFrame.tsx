import type { NotFoundFrameProps } from '@/core/slots/NotFoundFrame'
import { PublicShell } from '@/site/PublicShell'

/** Engrami's 404 frame (`@slot/NotFoundFrame`): the public shell, its header and footer. */
export function NotFoundFrame({ locale, children }: NotFoundFrameProps) {
  return (
    <PublicShell locale={locale}>
      <div className="state-screen">{children}</div>
    </PublicShell>
  )
}
