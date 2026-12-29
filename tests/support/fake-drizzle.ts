import type { Payload } from 'payload'

type Row = Record<string, unknown>

/** A statement as the stores wrote it: its SQL text with `?` for each value, and the values. */
export interface Rendered {
  text: string
  values: unknown[]
}

/** Flattens a drizzle `sql` template (its chunks, nested ones included) to text and values. */
export function render(query: unknown): Rendered {
  const out: Rendered = { text: '', values: [] }
  const walk = (chunk: unknown): void => {
    if (typeof chunk === 'object' && chunk !== null && 'queryChunks' in chunk) {
      for (const inner of (chunk as { queryChunks: unknown[] }).queryChunks) walk(inner)
    } else if (typeof chunk === 'object' && chunk !== null && 'value' in chunk) {
      const value = chunk.value
      if (Array.isArray(value)) out.text += value.join('')
      else {
        out.text += '?'
        out.values.push(value)
      }
    } else {
      out.text += '?'
      out.values.push(chunk)
    }
  }
  walk(query)
  out.text = out.text.replace(/\s+/g, ' ').trim()
  return out
}

/**
 * A drizzle handle for the stores' unit tests: each `execute` answers with the next batch of rows
 * (none once they ran out) and keeps the statement it received. The SQL itself runs against
 * PostgreSQL in the integration tests.
 */
export function fakeDrizzle(...answers: Row[][]) {
  const statements: Rendered[] = []
  const db = {
    execute: (query: unknown) => {
      statements.push(render(query))
      return Promise.resolve({ rows: answers.shift() ?? [] })
    },
    transaction: async <T>(run: (tx: unknown) => Promise<T>) => run(db),
  }
  const payload = { db: { drizzle: db, sessions: {} } } as unknown as Payload
  return { payload, statements }
}
