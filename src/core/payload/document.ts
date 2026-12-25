/**
 * Reading a field of a Payload document, the same way in every adapter (the kit's and its sites'):
 * a document comes typed loosely (`unknown`, a hook's `data`, a row read at depth 0), and each
 * adapter used to write its own `get` and `text`. One place now: what a field reads as, never
 * « [object Object] » for a relationship read deeper, nor « true » for a flag.
 */

/** The value of `key` in a document; undefined when the document is not an object. */
export function field(doc: unknown, key: string): unknown {
  return typeof doc === 'object' && doc !== null ? (Reflect.get(doc, key) as unknown) : undefined
}

/** A value as text: a string as it is, a number written out (an id, an amount); '' otherwise. */
export function asText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/** A value as an optional text: a string that is not empty; null otherwise. */
export function asOptionalText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** A field as text (`asText`). */
export const text = (doc: unknown, key: string): string => asText(field(doc, key))

/** A field as an optional text (`asOptionalText`). */
export const optionalText = (doc: unknown, key: string): string | null =>
  asOptionalText(field(doc, key))

/**
 * The id of a relationship: a string or a number as it is written (read at depth 0), or the `id` of
 * the document it points to (read deeper); null otherwise, never « null » nor « [object Object] ».
 */
export function asRelationId(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (typeof value === 'object' && value !== null) {
    const id: unknown = Reflect.get(value, 'id')
    return typeof id === 'string' || typeof id === 'number' ? String(id) : null
  }
  return null
}

/** A field that is a relationship, as its id (`asRelationId`). */
export const relationId = (doc: unknown, key: string): string | null =>
  asRelationId(field(doc, key))
