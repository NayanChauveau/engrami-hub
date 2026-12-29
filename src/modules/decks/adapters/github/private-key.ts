// The GitHub App's private key, from its secret to a PEM the adapter signs with.

import { createPrivateKey } from 'node:crypto'

/** Why the App's private key is refused: named, never shown. */
export const UNREADABLE_PRIVATE_KEY =
  'DECKS_GITHUB_APP_PRIVATE_KEY illisible : base64 du .pem attendu (ou PEM avec des \\n échappés).'

/**
 * The App's private key as a PEM. The deploy refuses a secret with a line break, so the secret
 * holds the .pem in base64 on one line (`base64 -i key.pem | tr -d '\n'`); a PEM kept on one line
 * with literal "\n" escapes is read too. Throws `UNREADABLE_PRIVATE_KEY` for anything else.
 */
export const githubPrivateKey = (value: string): string => {
  const text = value.trim()
  let pem = text.replace(/\\n/g, '\n')
  if (!text.startsWith('-----BEGIN')) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error(UNREADABLE_PRIVATE_KEY)
    pem = Buffer.from(text, 'base64').toString('utf8').trim()
  }
  try {
    createPrivateKey(pem)
  } catch {
    throw new Error(UNREADABLE_PRIVATE_KEY)
  }
  return pem
}
