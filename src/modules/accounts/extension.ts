import type { LucideIcon } from 'lucide-react'
import type { CollectionBeforeDeleteHook, Payload, PayloadRequest } from 'payload'
import { extensionsOf } from '@/core/modules/resolve'
import type { SiteModule } from '@/core/modules/types'

/** A page another module adds to the visitor's account (the account navigation links to it). */
export interface AccountLink {
  href: string
  label: string
  /** Drawn before the label in the navigation. */
  Icon?: LucideIcon
}

/**
 * What another module contributes to `accounts` (`extensions.accounts` of its manifest).
 *
 * - `beforeCustomerDelete` runs before a `customers` document is deleted, with the deletion's
 *   request and transaction, whatever deletes it (the visitor's own deletion, an administrator,
 *   the orphan sweep). If it throws, that document is not deleted and the deletion fails, to be
 *   reported and retried as any failed removal. Payload's deletion by `where` keeps going with
 *   the other documents and commits what succeeded, so writes made before the throw may stay:
 *   a contribution does its work in one statement, and is safe to run again.
 * - `accountLinks` lists the module's pages for the account navigation, in its language and order.
 * - `visitorName` gives the name the site shows for a signed-in visitor (the header's menu), for
 *   example an author's handle, or null; the site layer (src/site/PublicShell.tsx) reads it
 *   through `extensionsOf`, the first name given wins.
 */
export interface AccountsExtension {
  beforeCustomerDelete?(args: { req: PayloadRequest; customerId: number }): Promise<void>
  accountLinks?(locale: string): readonly AccountLink[]
  visitorName?(args: { payload: Payload; customerId: number }): Promise<string | null>
}

export const isAccountsExtension = (value: unknown): value is AccountsExtension => {
  if (typeof value !== 'object' || value === null) return false
  const remove: unknown = Reflect.get(value, 'beforeCustomerDelete')
  const links: unknown = Reflect.get(value, 'accountLinks')
  const name: unknown = Reflect.get(value, 'visitorName')
  const members = [remove, links, name]
  return (
    members.every((member) => member === undefined || typeof member === 'function') &&
    members.some((member) => member !== undefined)
  )
}

/**
 * The kit's `accounts` module (`accountsModule`) with Engrami's own deletion step: before a
 * `customers` document is deleted, in the deletion's request and transaction, every
 * `beforeCustomerDelete` of the site's modules runs (see AccountsExtension). The kit's extension
 * points for a deletion (`deletion.blockers`, `deletion.afterDeleted`) run before the visitor's
 * own deletion is allowed, or once the account is gone, with its Better Auth id and address only:
 * none runs inside the transaction with the customer's id, which the decks module needs (its rows
 * point to the customer, some with NOT NULL columns). Applied in src/modules/index.ts, the site's
 * module list, so no kit file changes.
 */
export function withCustomerDeletion(module: SiteModule): SiteModule {
  const beforeDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
    const customerId = Number(id)
    if (!Number.isSafeInteger(customerId)) return
    for (const extension of extensionsOf(req.payload, 'accounts', isAccountsExtension))
      await extension.beforeCustomerDelete?.({ req, customerId })
  }
  return {
    ...module,
    collections: (module.collections ?? []).map((collection) =>
      collection.slug === 'customers'
        ? {
            ...collection,
            hooks: {
              ...collection.hooks,
              beforeDelete: [...(collection.hooks?.beforeDelete ?? []), beforeDelete],
            },
          }
        : collection,
    ),
  }
}
