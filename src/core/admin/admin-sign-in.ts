// The browser's half of « Se connecter comme administrateur » (unauthorizedExit, admin-guard.ts),
// apart from admin-guard: that file reaches payload-totp, which must stay out of the admin's bundle
// (tests/architecture.test.ts, no server package in a client component).

/**
 * The button « Se connecter comme administrateur »: closes the visitor session, then opens the
 * administration's login page. False when the session could not be closed (nothing is opened).
 */
export async function signInAsAdministrator(
  exit: { href: string; signOut: string },
  go: (href: string) => void,
  send: typeof fetch = fetch,
): Promise<boolean> {
  const closed = await send(exit.signOut, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
    .then(async (response) => {
      // The body is read to the end: an unread answer stays open in the browser.
      await response.arrayBuffer()
      return response.ok
    })
    .catch(() => false)
  if (closed) go(exit.href)
  return closed
}
