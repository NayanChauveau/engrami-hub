// Signing in by a code in the HTTP suites: the way every site keeps open (CPT-097, `ALWAYS_OPEN`),
// where a link by email may be closed (`modules.accounts.methods`).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { site } from '../../src/core/site'
import { openMethods } from '../../src/modules/accounts/application/sign-in-methods'
import { present } from './present'

/** Whether this site opens the link by email (no credentials needed: listed, or no list). */
export const linkOpen = openMethods(site.modules.accounts?.methods, () => true).includes(
  'email-link',
)

const codeMail = z.object({ kind: z.string(), to: z.string(), code: z.string().optional() })

/** The last sign-in code the test mailbox (`ACCOUNTS_TEST_MAILBOX`) holds for `to`. */
export async function lastSignInCode(mailbox: string, to: string): Promise<string> {
  const mail = (await readFile(mailbox, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => codeMail.parse(JSON.parse(line) as unknown))
    .filter((entry) => entry.to === to && entry.kind === 'signInCode')
    .at(-1)
  return present(mail?.code)
}

/** `name=value` of the visitor's session cookie a response sets, if any. */
export function visitorSession(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((line) => line.startsWith('customer.session_token=') && !/Max-Age=0/i.test(line))
    ?.split(';')[0]
}

/**
 * Asks a code for `email`, types it, and returns the session cookie; `headers` gives each request
 * its own (a client address for the limiter, at least).
 */
export async function signInByCode(
  {
    origin,
    mailbox,
    headers,
  }: { origin: string; mailbox: string; headers: () => Record<string, string> },
  email: string,
): Promise<string> {
  const post = (path: string, body: unknown) =>
    fetch(`${origin}/api/auth/${path}`, {
      method: 'POST',
      headers: { ...headers(), Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const asked = await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
  assert.equal(asked.status, 200, 'code asked')
  const signedIn = await post('sign-in/email-otp', {
    email,
    otp: await lastSignInCode(mailbox, email),
  })
  assert.equal(signedIn.status, 200, 'code typed')
  return present(visitorSession(signedIn))
}
