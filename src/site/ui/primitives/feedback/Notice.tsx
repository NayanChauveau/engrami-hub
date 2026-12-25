import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/site/ui/primitives/alert'

export function Notice({
  children,
  tone = 'info',
  attributes,
}: {
  children: ReactNode
  tone?: 'info' | 'error'
  /** Added to the box: a site's design system hook (`data-ds`, its tone). None by default. */
  attributes?: Readonly<Record<string, string>> | undefined
}) {
  return (
    <Alert
      {...attributes}
      variant={tone === 'error' ? 'destructive' : 'default'}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}
