import { ViewDescription } from '@payloadcms/ui'
import type { StaticDescription } from 'payload'

/**
 * A collection's description above its list, never above a document (admin-groups.ts). Payload
 * renders the same Description slot in both views; only the list hands over its preferences.
 */
export function ListDescription(props: {
  collectionSlug?: string
  description?: StaticDescription
  listPreferences?: unknown
  searchParams?: unknown
}) {
  if (!('searchParams' in props) || props.description === undefined) return null
  return <ViewDescription description={props.description} />
}
