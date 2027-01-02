/**
 * How long a session lasts, by the client it was opened on (CPT-102, the sign-in architecture, doc 71):
 * the app's and the site's, each a setting of the site (`modules.accounts.sessions`, in days), and
 * sliding: a session used again is pushed back by its own length, at most once a day. Also the
 * short label of the device a session was opened on (CPT-103), read once from its user agent.
 * No library here: the Better Auth bridge receives this policy (server.ts) and applies it.
 */

/** Where a session was opened: the site's mobile app, or a browser. */
export type SessionClient = 'app' | 'web'

/** The length of a session, in days, by client. */
export interface SessionDurations {
  app: number
  web: number
}

/** Without a setting, what every site had before (Better Auth's own 7 days, for both). */
export const DEFAULT_SESSION_DAYS: SessionDurations = { app: 7, web: 7 }

/** A session slides at most once a day (Better Auth's `updateAge`): one write a day, not each call. */
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60

const DAY_MS = 24 * 60 * 60 * 1000

/** A device label is short: a crafted user agent never fills the list. */
const DEVICE_LABEL_MAX = 60

/** The site's durations: its setting where it has one, today's elsewhere. */
export function sessionDurations(
  config: { app?: number | undefined; web?: number | undefined } | undefined,
): SessionDurations {
  return {
    app: config?.app ?? DEFAULT_SESSION_DAYS.app,
    web: config?.web ?? DEFAULT_SESSION_DAYS.web,
  }
}

/**
 * The client of a request: the app when the Expo plugin marked it (its `expo-origin` header, or the
 * origin it copies from it) with the site's app scheme; a browser otherwise. A site without an app
 * has only browsers.
 */
export function clientOf(
  headers: { get(name: string): string | null },
  mobileScheme: string | undefined,
): SessionClient {
  if (!mobileScheme) return 'web'
  const app = `${mobileScheme}://`
  const origin = headers.get('expo-origin') ?? headers.get('origin')
  return origin === app ? 'app' : 'web'
}

const PLATFORMS: readonly [RegExp, string][] = [
  [/\biPad\b/, 'iPad'],
  [/\biPhone\b|\bCFNetwork\b/, 'iPhone'],
  [/\bAndroid\b|\bokhttp\b/i, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bMacintosh\b|\bMac OS X\b/, 'Mac'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b|\bX11\b/, 'Linux'],
]

// Order matters: Edge and Opera say Chrome too, Chrome says Safari too.
const BROWSERS: readonly [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bChrome\/|\bCriOS\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
]

const first = (table: readonly [RegExp, string][], text: string) =>
  table.find(([pattern]) => pattern.test(text))?.[1]

/**
 * « iPhone · app Atelier », « Mac · Safari »: the platform, then the app or the browser, without
 * versions; read once when the session opens. Nothing readable: a neutral label, never empty.
 */
export function deviceLabel(
  userAgent: string | null | undefined,
  client: SessionClient,
  appName: string,
): string {
  const text = (userAgent ?? '').slice(0, 512)
  const platform = first(PLATFORMS, text)
  const what = client === 'app' ? `app ${appName}` : first(BROWSERS, text)
  const label = platform && what ? `${platform} · ${what}` : (what ?? platform ?? 'Navigateur')
  return label.slice(0, DEVICE_LABEL_MAX)
}

/** What the Better Auth bridge applies (its own interface, `SessionPolicy` in devices.ts). */
export interface SessionPolicyOf {
  /** Better Auth's one length (the cookie's at creation): the longest of the two. */
  longestSeconds: number
  endFor(client: SessionClient, now: Date): Date
  clientOf(headers: { get(name: string): string | null }): SessionClient
  deviceOf(userAgent: string | null | undefined, client: SessionClient): string
}

/** The policy of a site: its durations, its app's scheme and its name (for the app's label). */
export function sessionPolicy(
  durations: SessionDurations,
  site: { mobileScheme: string | undefined; appName: string },
): SessionPolicyOf {
  return {
    longestSeconds: Math.max(durations.app, durations.web) * 24 * 60 * 60,
    endFor: (client, now) => new Date(now.getTime() + durations[client] * DAY_MS),
    clientOf: (headers) => clientOf(headers, site.mobileScheme),
    deviceOf: (userAgent, client) => deviceLabel(userAgent, client, site.appName),
  }
}
