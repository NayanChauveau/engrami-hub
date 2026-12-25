'use client'

import * as React from 'react'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { cn } from './utils'

/**
 * A modal dialog (Base UI): focus moves in and is trapped, Escape, a click beside it and the close
 * button close it, and the focus returns to what opened it. For a moment that needs the visitor's
 * full attention, such as a secret shown once; anything else belongs in the page.
 *
 * `dismissible={false}` keeps it open against a click beside it and against Escape (a secret shown
 * once would be lost): only its close buttons, or the caller (`open`), close it then.
 */
function Dialog({
  dismissible = true,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & { dismissible?: boolean }) {
  return (
    <DialogPrimitive.Root
      data-slot="dialog"
      disablePointerDismissal={!dismissible}
      onOpenChange={(open, details) => {
        // Not dismissible: only a close button (DialogClose, the corner one) closes it.
        if (!dismissible && !open && details.reason !== 'close-press') {
          details.cancel()
          return
        }
        onOpenChange?.(open, details)
      }}
      {...props}
    />
  )
}

/** What opens the dialog; `render` draws it as another element (a styled Button). */
function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

/**
 * The dialog itself, named by `title` (and described by `description`); `closeLabel` names the
 * corner close button in the visitor's language. `finalFocus` is where the focus goes once closed
 * (what opened it by default; a dialog with no trigger names it).
 */
function DialogContent({
  title,
  description,
  closeLabel,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Popup>, 'title' | 'className'> & {
  title: React.ReactNode
  description?: React.ReactNode
  closeLabel: string
  className?: string
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl bg-card p-6 text-sm text-card-foreground shadow-lg ring-1 ring-foreground/10 outline-none',
          className,
        )}
        {...props}
      >
        <div className="flex flex-col gap-1.5 pr-8">
          <DialogPrimitive.Title className="text-lg font-semibold">{title}</DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="text-muted-foreground">
              {description}
            </DialogPrimitive.Description>
          ) : null}
        </div>
        {children}
        <DialogPrimitive.Close
          className="absolute top-4 right-4 cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label={closeLabel}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  )
}

export { Dialog, DialogClose, DialogContent, DialogFooter, DialogTrigger }
