'use client'
import { XIcon } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore, type KeyboardEvent, type Ref } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ds/primitives/field'
import { Input } from '@ds/primitives/input'
import { catalogueMessages } from '../catalogue-messages'
import { tagSlug } from '../domain/tags'

/** An existing tag offered while typing. */
interface TagSuggestion {
  slug: string
  label: string
}

/** Up to 10 existing tags starting like `prefix`, from the hub's public endpoint (`/api/tags/suggest`). */
export type SuggestTags = (prefix: string, signal: AbortSignal) => Promise<TagSuggestion[]>

const isSuggestion = (value: unknown): value is TagSuggestion =>
  typeof Reflect.get(Object(value), 'slug') === 'string' &&
  typeof Reflect.get(Object(value), 'label') === 'string'

/** The endpoint's answer; nothing at all when it fails (the field works without suggestions). */
export const fetchTagSuggestions: SuggestTags = async (prefix, signal) => {
  try {
    const response = await fetch(`/api/tags/suggest?q=${encodeURIComponent(prefix)}`, {
      signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return []
    const tags: unknown = Reflect.get(Object(await response.json()), 'tags')
    return Array.isArray(tags) ? tags.filter(isSuggestion) : []
  } catch {
    return []
  }
}

/** Two spellings of one tag are one chip: compared by slug (by the text when it has none). */
const keyOf = (label: string) => {
  const slug = tagSlug(label)
  return slug.ok ? slug.value : label.trim().toLowerCase()
}
const clean = (label: string) => label.trim().replace(/\s+/g, ' ')

/** Waits this long after a keystroke before asking for suggestions. */
const SUGGEST_DELAY_MS = 150

/** False on the server and while hydrating, true once the page runs its scripts. */
const subscribeNothing = () => () => undefined
const useScripted = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  )

/**
 * A tag field. Without JavaScript (and before hydration), a plain text field of comma-separated
 * tags. With it, the tags become chips (a comma or Enter adds one, Backspace on an empty field
 * takes the last back, each has its remove button), and existing tags are suggested while typing
 * (a listbox: arrows to move, Enter to choose, Escape to close). `value` holds the chips then
 * what is being typed, so a form submitted mid-word sends it too; it is read once, at mount (a
 * form that resets the field gives it a new `key`).
 */
export function TagInput({
  locale,
  id,
  name,
  label,
  description,
  error,
  value,
  onChange,
  onBlur,
  inputRef,
  disabled,
  maxLength = 40,
  suggest = fetchTagSuggestions,
}: {
  locale: Locale
  id: string
  name: string
  label: string
  description?: string | undefined
  error?: string | undefined
  value: readonly string[]
  onChange: (next: string[]) => void
  onBlur?: (() => void) | undefined
  /** The text field, for the form to focus it when the field is invalid. */
  inputRef?: Ref<HTMLInputElement> | undefined
  disabled?: boolean | undefined
  maxLength?: number
  suggest?: SuggestTags
}) {
  const t = catalogueMessages[locale].tags
  const mounted = useScripted()
  const [chips, setChips] = useState<string[]>(() => value.map(clean).filter(Boolean))
  const [draft, setDraft] = useState('')
  // The suggestions for one text: shown only while that text is still the one typed.
  const [found, setFound] = useState<{ typed: string; options: TagSuggestion[] }>({
    typed: '',
    options: [],
  })
  const options = found.typed !== '' && found.typed === draft.trim() ? found.options : []
  const [active, setActive] = useState(-1)
  const focusField = () => {
    document.getElementById(id)?.focus()
  }
  const listId = `${id}-suggestions`
  const descriptionId = description ? `${id}-description` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined

  // Suggestions for what is being typed, once it pauses; a newer keystroke cancels the request.
  useEffect(() => {
    const typed = draft.trim()
    if (!mounted || !typed) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void suggest(typed, controller.signal).then((answer) => {
        if (controller.signal.aborted) return
        const taken = new Set(chips.map(keyOf))
        setFound({
          typed,
          options: answer.filter((option) => !taken.has(option.slug)).slice(0, 10),
        })
        setActive(-1)
      })
    }, SUGGEST_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [draft, chips, mounted, suggest])

  const emit = (nextChips: readonly string[], nextDraft: string) => {
    const typed = clean(nextDraft)
    onChange([...nextChips, ...(typed ? [typed] : [])])
  }
  const added = (labels: readonly string[]) => {
    const next = [...chips]
    for (const raw of labels) {
      const one = clean(raw)
      if (one && !next.some((chip) => keyOf(chip) === keyOf(one))) next.push(one)
    }
    return next
  }
  const settle = (nextChips: string[], nextDraft = '') => {
    setChips(nextChips)
    setDraft(nextDraft)
    setFound({ typed: '', options: [] })
    setActive(-1)
    emit(nextChips, nextDraft)
  }
  const commit = () => {
    if (!draft.trim()) return false
    settle(added([draft]))
    return true
  }
  const remove = (index: number) => {
    const next = chips.filter((_, at) => at !== index)
    setChips(next)
    emit(next, draft)
    focusField()
  }
  const type = (text: string) => {
    if (text.includes(',')) {
      const parts = text.split(',')
      const rest = parts.pop() ?? ''
      settle(added(parts), rest)
      return
    }
    setDraft(text)
    emit(chips, text)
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
      setFound({ typed: '', options: [] })
      setActive(-1)
    } else if (event.key === 'Enter') {
      const chosen = active >= 0 ? options[active] : undefined
      if (chosen) {
        event.preventDefault()
        settle(added([chosen.label]))
      } else if (commit()) event.preventDefault()
    } else if (event.key === 'Backspace' && draft === '' && chips.length > 0) {
      event.preventDefault()
      remove(chips.length - 1)
    }
  }
  return (
    <Field data-invalid={Boolean(error)} data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {mounted ? (
        <div className="flex min-w-0 flex-col gap-2">
          {chips.length > 0 && (
            <ul aria-label={t.chosen} className="flex flex-wrap gap-1.5">
              {chips.map((chip, index) => (
                <li
                  key={keyOf(chip)}
                  className="inline-flex max-w-full items-center gap-1 rounded-label border border-primary bg-primary py-0.5 pr-1 pl-3 text-sm font-medium text-primary-foreground"
                >
                  <span className="wrap-anywhere">{chip}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t.removeChip(chip)}
                    disabled={disabled}
                    className="rounded-label text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
                    onClick={() => {
                      remove(index)
                    }}
                  >
                    <XIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="relative">
            <Input
              ref={inputRef}
              id={id}
              type="text"
              role="combobox"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={maxLength}
              disabled={disabled}
              value={draft}
              aria-autocomplete="list"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy}
              onChange={(event) => {
                type(event.target.value)
              }}
              onKeyDown={keyDown}
              // What is typed stays as typed (it is already in `value`): turning it into a chip here
              // would move the form under the pointer between the press and the release of a click.
              onBlur={() => {
                setFound({ typed: '', options: [] })
                setActive(-1)
                onBlur?.()
              }}
            />
            <ul
              id={listId}
              role="listbox"
              aria-label={t.suggestions}
              hidden={options.length === 0}
              className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
            >
              {options.map((option, index) => (
                <li
                  key={option.slug}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className="cursor-pointer rounded-md px-3 py-2 text-sm wrap-anywhere aria-selected:bg-muted"
                  // Kept from taking the focus: the field's blur would close the list first.
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                  onClick={() => {
                    settle(added([option.label]))
                    focusField()
                  }}
                >
                  {option.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <Input
          id={id}
          name={name}
          type="text"
          autoComplete="off"
          defaultValue={value.join(', ')}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      )}
      {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </Field>
  )
}
