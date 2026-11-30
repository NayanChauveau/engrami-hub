import type { Payload } from 'payload'
import { visitorCookies } from '@/core/http/visitor-cookies'
import { customerIdOf } from '../adapters/payload/access'

/**
 * The visitor's `customers` id for **showing** a page, read like the site's header reads it: the
 * visitor's cookies only, as a same-origin request. A visitor who arrives from another site (a
 * shared link) then sees their own state (« Suivre », their author space) instead of « Se
 * connecter ». Read only: the server actions keep `signedInCustomer`, with its CSRF rule.
 */
export async function displayedCustomerFrom(
  payload: Pick<Payload, 'auth' | 'config'>,
  requestHeaders: Headers,
): Promise<number | null> {
  const visitor = visitorCookies(requestHeaders.get('cookie') ?? '', payload.config.cookiePrefix)
  if (!visitor) return null
  try {
    const { user } = await payload.auth({
      headers: new Headers({ cookie: visitor, 'sec-fetch-site': 'same-origin' }),
    })
    return customerIdOf(user)
  } catch {
    // As the header does: a session that cannot be read shows the page signed out.
    return null
  }
}
