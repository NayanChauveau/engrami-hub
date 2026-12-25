import * as React from 'react'
import { mergeProps } from '@base-ui/react/merge-props'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/site/ui/primitives/utils'

const buttonVariants = cva(
  "group/button cursor-pointer disabled:cursor-not-allowed inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/80',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50',
        destructive:
          'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-11 gap-1.5 px-6 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        icon: 'size-8',
        'icon-xs':
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
        'icon-lg': 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

type ButtonProps = React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    /**
     * Dresses its only child (a link, most often) as the button instead of rendering a <button>:
     * the child keeps its own role and text. Kept from the Radix version; same as `render`.
     */
    asChild?: boolean
    /** Base UI's way: the element to render instead of the <button>, the children inside it. */
    render?: React.ReactElement<Record<string, unknown>>
  }

/**
 * shadcn's button. A plain <button> or a dressed element, without a client component, so a
 * Server Component renders it as is. The props are merged as Base UI merges them (mergeProps:
 * class names joined, handlers chained), the element's own props last.
 */
function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  render,
  children,
  ...props
}: ButtonProps) {
  const own = {
    'data-slot': 'button',
    'data-variant': variant,
    'data-size': size,
    className: cn(buttonVariants({ variant, size, className })),
    ...props,
  }
  if (render) return dress(render, own, children)
  if (asChild) {
    const child = React.Children.only(children)
    if (!React.isValidElement<Record<string, unknown>>(child))
      throw new Error('Button asChild expects one element as its child.')
    return dress(child, own)
  }
  return <button {...own}>{children}</button>
}

function dress(
  element: React.ReactElement<Record<string, unknown>>,
  own: Record<string, unknown>,
  ...children: React.ReactNode[]
) {
  const merged: Record<string, unknown> = mergeProps(own, element.props)
  const ownRef = own['ref'] as React.Ref<unknown> | undefined
  const elementRef = element.props['ref'] as React.Ref<unknown> | undefined
  if (ownRef && elementRef) merged['ref'] = composeRefs(ownRef, elementRef)
  return children.length > 0
    ? React.cloneElement(element, merged, ...children)
    : React.cloneElement(element, merged)
}

function composeRefs(...refs: React.Ref<unknown>[]) {
  return (node: unknown) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    }
  }
}

export { Button, buttonVariants }
