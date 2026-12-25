// The suite never inherits a real credential (tests/suite-env.test.ts). Its stages load the env
// files of the folder themselves (Next: .env, .env.test, .env.test.local; Payload: .env.local), so
// emptying the keys of the shell is not enough: a key written only in such a file is emptied too.
// An explicit empty value wins over dotenv, which never overrides a variable that is set.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A provider credential: any key of these providers, and any webhook secret, whatever its provider
 * (STRIPE_TEST_CONNECT_WEBHOOK_SECRET, or one a site adds).
 * @param {string} key
 */
export function isCredential(key) {
  return /^(STRIPE_|SMTP_|BOOTSTRAP_|EMAIL_|GOOGLE_MAPS_)/.test(key) || /_WEBHOOK_SECRET$/.test(key)
}

/**
 * The keys written in the env files of a folder (`.env`, `.env.*`), never `.env.example`.
 * @param {string} directory
 * @returns {string[]}
 */
export function envFileKeys(directory) {
  if (!existsSync(directory)) return []
  const files = readdirSync(directory).filter(
    (name) => /^\.env(\..+)?$/.test(name) && name !== '.env.example',
  )
  const keys = new Set()
  for (const name of files) {
    let text
    try {
      text = readFileSync(join(directory, name), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
      if (match?.[1]) keys.add(match[1])
    }
  }
  return [...keys]
}

/**
 * A copy of `env` where every credential, of the shell or of the folder's env files, is empty.
 * @param {Record<string, string | undefined>} env
 * @param {string} directory
 * @returns {Record<string, string | undefined>}
 */
export function withoutCredentials(env, directory) {
  const result = { ...env }
  for (const key of [...Object.keys(env), ...envFileKeys(directory)])
    if (isCredential(key)) result[key] = ''
  return result
}
