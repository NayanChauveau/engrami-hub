import type { FieldValues, Path, UseFormSetError } from 'react-hook-form'

/** The server's error codes a form can show under one of its fields, with the text to show. */
export type ServerFieldErrors<Values extends FieldValues> = Readonly<
  Record<string, { field: Path<Values>; message: string }>
>

/**
 * A refusal of the server under the field it is about (STARTER.md, « Lectures, écritures et
 * formulaires »): `code` found in `table`, the error is set on its field (type `server`) and the
 * focus goes there (`focus`, usually `focusWhenFree` of useFieldFocus). True when it was a field's;
 * false otherwise, for the form's own message (`root.server`). Nothing typed is cleared.
 */
export function attachServerError<Values extends FieldValues>(
  code: unknown,
  table: ServerFieldErrors<Values>,
  { setError, focus }: { setError: UseFormSetError<Values>; focus: (name: Path<Values>) => void },
): boolean {
  if (typeof code !== 'string') return false
  const failure = new Map(Object.entries(table)).get(code)
  if (!failure) return false
  setError(failure.field, { type: 'server', message: failure.message })
  focus(failure.field)
  return true
}
