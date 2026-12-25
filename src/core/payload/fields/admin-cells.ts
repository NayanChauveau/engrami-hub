/**
 * List cells for fields that store what a person does not read: cents and ids. Spread into a
 * field's `admin.components`, e.g. `admin: { components: eurosCell }`.
 */

/** Cents shown in euros: « 1 250,00 € » (components/cells.tsx). */
export const eurosCell = { Cell: '/core/admin/components/cells#EurosCell' } as const

/**
 * An id stored as text shown as the name of its document, linked to it
 * (components/LinkedNameCell.tsx): `linkedNameCell('artists', 'artistName')`; with `by`, the value
 * is that field of the document instead of its id (`linkedNameCell('customers', 'email',
 * 'authUserId')`).
 */
export function linkedNameCell(collection: string, title: string, by?: string) {
  return {
    Cell: {
      path: '/core/admin/components/LinkedNameCell#LinkedNameCell',
      serverProps: { collection, title, ...(by ? { by } : {}) },
    },
  } as const
}
