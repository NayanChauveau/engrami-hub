// The browser suite's administrator, kept in a file of the run's output folder (Playwright empties
// it at the start of each run): when Playwright restarts its worker after a failed test, the module
// state is gone, and the new worker would register the first account again, which is refused,
// failing every later test that signs in (série 56, 29 December 2026). It reads the file instead.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface BrowserAdmin {
  email: string
  password: string
  secret: string
}

/** The password and TOTP secret an earlier worker of this run enrolled; null when none did. */
export function recallAdmin(file: string): Pick<BrowserAdmin, 'password' | 'secret'> | null {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<BrowserAdmin>
    return typeof saved.password === 'string' && typeof saved.secret === 'string' && saved.secret
      ? { password: saved.password, secret: saved.secret }
      : null
  } catch {
    return null
  }
}

/** Written once the account is enrolled: readable by this user only. */
export function rememberAdmin(file: string, admin: BrowserAdmin) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ password: admin.password, secret: admin.secret }), {
    mode: 0o600,
  })
}
