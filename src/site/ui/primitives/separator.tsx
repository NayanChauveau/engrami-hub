'use client'

import * as React from 'react'
import { Separator as SeparatorPrimitive } from '@base-ui/react/separator'
import { cn } from '@/site/ui/primitives/utils'

/**
 * shadcn's separator on Base UI. `decorative` (the default, as with Radix) only draws the line,
 * hidden from assistive technologies (role="none"); `decorative={false}` announces a separator
 * (Base UI: role="separator" and its orientation).
 */
function Separator({
  className,
  orientation = 'horizontal',
  decorative = true,
  ...props
}: React.ComponentProps<'div'> & {
  orientation?: 'horizontal' | 'vertical'
  decorative?: boolean
}) {
  const shared = {
    'data-slot': 'separator',
    className: cn(
      'shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch',
      className,
    ),
  }
  if (decorative) return <div role="none" data-orientation={orientation} {...shared} {...props} />
  return <SeparatorPrimitive orientation={orientation} {...shared} {...props} />
}

export { Separator }
