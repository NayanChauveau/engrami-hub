'use client'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { menuButton, menuField, menuFocus as focus } from './menu-styles'

/**
 * A choice among links, in a native disclosure: it opens and each choice applies without
 * JavaScript (a link keeps the rest of the request). With it, a click outside or Escape closes the
 * menu, the focus back on its button. `label` names the menu: shown before the current choice
 * (« Trier par Pertinents »), or only to assistive technologies with `hideLabel` (a field's own
 * label already shows it).
 */
export function LinkMenu({
  label,
  hideLabel = false,
  current,
  items,
  wide = false,
  alignEnd = false,
}: {
  label: string
  hideLabel?: boolean
  current: string
  items: readonly { key: string; label: string; href: string; active: boolean; lang?: string }[]
  /** The button takes its field's whole width (in the filters' panel). */
  wide?: boolean
  /** The list opens from the button's right edge on a phone (the panel's right-hand menu). */
  alignEnd?: boolean
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const details = menu.current
      if (details?.open && event.target instanceof Node && !details.contains(event.target))
        details.open = false
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
    }
  }, [])
  return (
    <details
      ref={menu}
      className={`group/menu relative ${wide ? 'w-full' : ''}`}
      onKeyDown={(event) => {
        const details = menu.current
        if (event.key !== 'Escape' || !details?.open) return
        event.preventDefault()
        details.open = false
        details.querySelector('summary')?.focus()
      }}
    >
      <summary className={wide ? menuField : menuButton}>
        <span className="flex min-w-0 items-center gap-2">
          <span className={hideLabel ? 'sr-only' : 'text-muted-foreground'}>{label}</span>
          <span className="truncate font-semibold">{current}</span>
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition group-open/menu:rotate-180"
        />
      </summary>
      <ul
        aria-label={label}
        className={`absolute ${alignEnd ? 'right-0 lg:right-auto lg:left-0' : 'left-0'} z-30 mt-2 flex max-h-80 max-w-[calc(100vw-3rem)] flex-col gap-0.5 overflow-auto rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-lg ${wide ? 'w-max min-w-full' : 'w-64'}`}
      >
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              lang={item.lang}
              aria-current={item.active ? 'true' : undefined}
              className={`flex min-h-10 items-center justify-between gap-3 rounded-lg px-3 text-sm hover:bg-muted aria-[current=true]:font-semibold ${focus}`}
            >
              {item.label}
              {item.active ? (
                <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-brand" />
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  )
}
