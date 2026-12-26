'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  get,
  type FieldErrors,
  type FieldValues,
  type Path,
  type SubmitErrorHandler,
  type UseFormSetFocus,
} from 'react-hook-form'

/**
 * Where the focus goes in a React Hook Form form (STARTER.md, « Lectures, écritures et
 * formulaires »; the rule of the design system: no native bubble, `noValidate`, checked at the
 * first blur then while correcting, `shouldFocusError: false`).
 *
 * - `onInvalid`, the form's `SubmitErrorHandler`: the first field in error, in `order`, the order
 *   the fields are shown (Controller and register do not mount in that order, so RHF's own focus
 *   may pick a field further down).
 * - `focusWhenFree(name)`: the focus on a field once `busy` is false again (an answer of the server
 *   that names a field, while the form's fields are still disabled by the sending).
 */
export function useFieldFocus<Values extends FieldValues>({
  order,
  setFocus,
  busy = false,
}: {
  order: readonly Path<Values>[]
  setFocus: UseFormSetFocus<Values>
  busy?: boolean
}) {
  const pending = useRef<Path<Values> | null>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (busy || !pending.current) return
    setFocus(pending.current)
    pending.current = null
  }, [busy, asked, setFocus])
  const onInvalid: SubmitErrorHandler<Values> = useCallback(
    (errors: FieldErrors<Values>) => {
      const first = firstInvalid(order, errors)
      if (first) setFocus(first)
    },
    [order, setFocus],
  )
  const focusWhenFree = useCallback((name: Path<Values>) => {
    pending.current = name
    setAsked((count) => count + 1)
  }, [])
  return { onInvalid, focusWhenFree }
}

/** The first field of `order` that has an error, nested names (`address.city`) included. */
export function firstInvalid<Values extends FieldValues>(
  order: readonly Path<Values>[],
  errors: FieldErrors<Values>,
): Path<Values> | undefined {
  return order.find((name) => get(errors, name) !== undefined)
}
