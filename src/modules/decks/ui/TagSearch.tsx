'use client'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Input } from '@ds/primitives/input'
import { fetchTagSuggestions, type SuggestTags } from './TagInput'

/** Waits this long after a keystroke before asking for suggestions. */
const SUGGEST_DELAY_MS = 150

/**
 * The catalogue's tag search: a `tag` field of the page's GET form. Without JavaScript, a plain
 * text field sent by the search button. With it, existing tags are suggested while typing (a
 * listbox: arrows to move, Enter or a click to choose, Escape to close), and choosing one sends
 * the form at once, the tag added to the page's filters. Tags already filtering are not offered.
 */
export function TagSearch({
  id,
  label,
  describedBy,
  taken,
  disabled,
  suggest = fetchTagSuggestions,
}: {
  id: string
  /** The suggestions list's accessible name. */
  label: string
  describedBy?: string | undefined
  /** The slugs already filtering the page. */
  taken: readonly string[]
  disabled?: boolean | undefined
  suggest?: SuggestTags
}) {
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [found, setFound] = useState<{
    typed: string
    options: { slug: string; label: string }[]
  }>({ typed: '', options: [] })
  const [active, setActive] = useState(-1)
  const options = found.typed !== '' && found.typed === draft.trim() ? found.options : []
  const listId = `${id}-suggestions`

  useEffect(() => {
    const typed = draft.trim()
    if (!typed) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void suggest(typed, controller.signal).then((answer) => {
        if (controller.signal.aborted) return
        setFound({
          typed,
          options: answer.filter((option) => !taken.includes(option.slug)).slice(0, 10),
        })
        setActive(-1)
      })
    }, SUGGEST_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [draft, taken, suggest])

  const close = () => {
    setFound({ typed: '', options: [] })
    setActive(-1)
  }
  /** The chosen tag's slug goes in the field, and the form is sent with it. */
  const choose = (option: { slug: string }) => {
    flushSync(() => {
      setDraft(option.slug)
      close()
    })
    input.current?.form?.requestSubmit()
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const open = options.length > 0
    if (event.key === 'ArrowDown' && open) {
      event.preventDefault()
      setActive((at) => (at + 1) % options.length)
    } else if (event.key === 'ArrowUp' && open) {
      event.preventDefault()
      setActive((at) => (at <= 0 ? options.length - 1 : at - 1))
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    } else if (event.key === 'Enter') {
      const chosen = active >= 0 ? options[active] : undefined
      if (chosen) {
        event.preventDefault()
        choose(chosen)
      }
    }
  }

  return (
    <div className="relative">
      <Input
        ref={input}
        id={id}
        name="tag"
        type="text"
        role="combobox"
        maxLength={40}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={disabled}
        value={draft}
        aria-autocomplete="list"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          setDraft(event.target.value)
        }}
        onKeyDown={keyDown}
        onBlur={close}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        hidden={options.length === 0}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {options.map((option, index) => (
          <li
            key={option.slug}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className="cursor-pointer rounded-md px-3 py-2 text-sm wrap-anywhere hover:bg-muted aria-selected:bg-muted"
            // Kept from taking the focus: the field's blur would close the list first.
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={() => {
              choose(option)
            }}
          >
            {option.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
