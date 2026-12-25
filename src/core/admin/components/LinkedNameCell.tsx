import type { Payload } from 'payload'
import { cache } from 'react'
import { formatAdminURL } from 'payload/shared'

/**
 * A list cell for a field that holds another document's id as text (`artistId`): that document's
 * name, linked to it, instead of « 12 ». Server component: Payload hands it the local API. Set with
 * `linkedNameCell('artists', 'artistName')` (core/payload/fields/admin-cells.ts), or with a third
 * argument when the value is another field of the document (`authUserId`). A value that matches
 * nothing shows as it is. In a list's first column, the cell opens the row's own document instead,
 * as Payload's default cell does: Payload leaves that link to a custom cell.
 */
export async function LinkedNameCell({
  cellData,
  payload,
  link,
  linkURL,
  collectionSlug,
  rowData,
  collection,
  title,
  by,
}: {
  cellData?: unknown
  payload: Payload
  /** The list's first column: the cell opens the row's document. */
  link?: boolean
  /** The row's address when its collection sets `formatDocURL`. */
  linkURL?: string
  /** The list's collection and the row, to open it from the first column. */
  collectionSlug?: string
  rowData?: { id?: unknown }
  collection: string
  title: string
  /** The field of the document the value matches; its id otherwise. */
  by?: string
}) {
  const documentURL = (slug: string, id: string) =>
    formatAdminURL({
      adminRoute: payload.config.routes.admin,
      path: `/collections/${slug}/${encodeURIComponent(id)}`,
    })
  const rowId = rowData?.id
  const rowURL =
    linkURL ??
    (collectionSlug && (typeof rowId === 'string' || typeof rowId === 'number')
      ? documentURL(collectionSlug, String(rowId))
      : undefined)
  const shown = (text: string) =>
    link && rowURL ? <a href={rowURL}>{text}</a> : <span>{text}</span>
  if (typeof cellData !== 'string' && typeof cellData !== 'number') return shown('—')
  if (cellData === '') return shown('—')
  const id = String(cellData)
  const found = await nameOf(payload, collection, title, by ?? 'id', id)
  if (found === null || link) return shown(found?.name ?? id)
  return <a href={documentURL(collection, found.id)}>{found.name}</a>
}

/** One read per document and per render, however many rows show it. */
const nameOf = cache(
  async (
    payload: Payload,
    collection: string,
    title: string,
    by: string,
    value: string,
  ): Promise<{ id: string; name: string } | null> => {
    const { docs } = (await payload
      .find({
        collection,
        where: { [by]: { equals: value } },
        limit: 1,
        depth: 0,
        pagination: false,
        select: { [title]: true },
      } as Parameters<Payload['find']>[0])
      .catch(() => ({ docs: [] }))) as { docs: Record<string, unknown>[] }
    const document = docs[0]
    const name = document?.[title]
    const id = document?.['id']
    return typeof name === 'string' &&
      name !== '' &&
      (typeof id === 'string' || typeof id === 'number')
      ? { id: String(id), name }
      : null
  },
)
