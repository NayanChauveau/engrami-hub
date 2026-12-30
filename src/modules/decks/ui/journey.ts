/**
 * The visitor's journey, as Umami events (the audience measurement of src/core/http/analytics.ts:
 * cookieless, production builds only). Each step is a bare name: no property, so nothing about the
 * visitor, the account or the deck travels with it (the page address of a public page already
 * says which deck). A funnel report in Umami chains them with the page views.
 *
 * Clicks are marked with `data-umami-event` (the tracker sends them itself, after the page's
 * filter); outcomes confirmed by the server go through `trackJourney`.
 */
export const journeyEvent = {
  /** « Suivre dans Anki » clicked on a deck page (the button, or its sign-in link when signed out). */
  followClick: 'suivre-clic',
  /** The server confirmed the follow. */
  followed: 'deck-suivi',
  /** The add-on's AnkiWeb page opened from the site. */
  addonOpened: 'extension-ouverte',
  /** An Anki was authorized on the account (the add-on's code approved). */
  ankiConnected: 'anki-connecte',
  /** An author created a deck in their space. */
  deckCreated: 'deck-cree',
} as const

type JourneyEvent = (typeof journeyEvent)[keyof typeof journeyEvent]

type Payload = Record<string, unknown>

interface TrackerWindow {
  umami?: { track: (payload: (props: Payload) => Payload) => unknown } | undefined
}

declare global {
  interface Window {
    /** The tracker the analytics script tag installs (src/core/ui/Analytics.tsx). */
    umami?: TrackerWindow['umami']
  }
}

/**
 * Sends one journey event, if the tracker is there (it is not in next dev, the tests, with Do Not
 * Track or a blocker: then nothing happens). `privateLocale`: the event comes from a private page
 * (the account pages, the Anki authorization), whose address the filter never sends; it is then
 * attached to the locale's home, without referrer, like the kit's purchase event.
 */
export function trackJourney(
  name: JourneyEvent,
  { privateLocale }: { privateLocale?: string } = {},
  target: TrackerWindow | undefined = typeof window === 'undefined' ? undefined : window,
): boolean {
  const umami = target?.umami
  if (!umami) return false
  try {
    umami.track((props) => ({
      ...props,
      ...(privateLocale === undefined ? {} : { url: `/${privateLocale}`, referrer: '' }),
      name,
    }))
  } catch {
    // Measurement never breaks the page.
    return false
  }
  return true
}
