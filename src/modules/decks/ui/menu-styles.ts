import { buttonVariants } from '@ds/primitives/button'
import { cn } from '@ds/primitives/utils'

/** The site's one focus mark, the design system's own (fields and buttons): a ring around the box. */
export const menuFocus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

const disclosure = 'cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden'

/** The row's buttons (filters, sort): the design system's secondary button, at the controls' height. */
export const menuButton = cn(buttonVariants({ variant: 'outline', size: 'lg' }), disclosure, 'px-4')

/** A menu filling its field in the filters' panel: the same button, as wide as its field. */
export const menuField = cn(
  buttonVariants({ variant: 'outline', size: 'lg' }),
  disclosure,
  'w-full justify-between px-3',
)
