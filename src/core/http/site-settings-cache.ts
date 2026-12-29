import type { Payload } from 'payload'

const read = (payload: Payload) => payload.findGlobal({ slug: 'site-settings', depth: 0 })
type SiteSettingsDoc = Awaited<ReturnType<typeof read>>

/** How long a reading of the site's settings serves the next requests of this process. */
export const SITE_SETTINGS_TTL_MS = 5_000

interface Kept {
  at: number
  settings: Promise<SiteSettingsDoc>
}

// One reading per process, on globalThis: Next.js loads this module once per bundle (the pages, the
// API routes), and the administration's save, in an API route, must forget the pages' reading too.
const store = globalThis as { siteStarterSiteSettings?: { kept: Kept | null } }
const shared = (store.siteStarterSiteSettings ??= { kept: null })

/**
 * The site's settings (maintenance, testers…), read at most once every few seconds per process
 * instead of at every request (audit of 13 December 2026): saving them forgets the reading at
 * once (SiteSettings' afterChange), and a failed reading is never kept.
 */
export function siteSettingsOf(payload: Payload, now = Date.now()): Promise<SiteSettingsDoc> {
  const kept = shared.kept
  if (kept && now - kept.at < SITE_SETTINGS_TTL_MS) return kept.settings
  const settings = read(payload)
  shared.kept = { at: now, settings }
  settings.catch(() => {
    if (shared.kept?.settings === settings) shared.kept = null
  })
  return settings
}

/** Saved in the administration: the next request reads the new settings. */
export function forgetSiteSettings() {
  shared.kept = null
}
