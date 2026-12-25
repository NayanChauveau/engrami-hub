'use client'
import { useDocumentInfo } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'

/**
 * Payload does not re-render server fields after a save: refresh the page data when it ends.
 * A save is when the document's `updatedAt` changes. Not `lastUpdateTime`: document locking moves
 * it on every form-state round trip while someone types, and refreshing then put the saved values
 * back into the form, erasing what was being typed (3 December 2026, « Comptes de test »).
 */
export function TranslationRefresh() {
  const { data } = useDocumentInfo()
  const savedAt = savedAtOf(data)
  const router = useRouter()
  const previous = useRef(savedAt)
  useEffect(() => {
    const before = previous.current
    previous.current = savedAt
    if (refreshAfter(before, savedAt)) router.refresh()
  }, [savedAt, router])
  return null
}

/** The saved document's `updatedAt`, or undefined before its first save. */
export function savedAtOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('updatedAt' in data)) return undefined
  return typeof data.updatedAt === 'string' ? data.updatedAt : undefined
}

/** Once per save: a new `updatedAt` after a known one; never while the form is only typed in. */
export function refreshAfter(previous: string | undefined, current: string | undefined): boolean {
  return previous !== undefined && current !== undefined && current !== previous
}
