import type { SiteConfig } from '../site'

/**
 * Audience measurement with the self-hosted Umami of the infrastructure (cookieless; contract in
 * infra-traefik's README, "Statistiques (Umami)"). Off unless site.config.json has `analytics`,
 * and only in production builds: next dev and the test suites never load the tracker.
 *
 * The tracker runs on public pages only (the [locale] layout), never in the administration. It
 * sends the page address with its query string, so that utm_* campaigns are recorded; Umami's
 * `data-exclude-search` would drop them too. A filter (window.umamiBeforeSend) trims every
 * address instead: only utm_* parameters are kept, the fragment is removed, and the private
 * pages are never sent, not even as the referrer of the next page: the order pages (tracking
 * links carry the order reference, the access page) and the site's own `analytics.privatePaths`
 * (a payment link carrying its token, an account page).
 */
export type Analytics = NonNullable<SiteConfig['analytics']>

/**
 * The campaign parameters (utm_*) of a request, as a query string to carry over a redirection
 * (`?utm_source=…`, or '' without any): a visit arriving through `/` keeps its source once
 * redirected to its page, and nothing else of the address follows.
 */
export function campaignQuery(
  searchParams: Record<string, string | string[] | undefined> | URLSearchParams,
): string {
  const query = new URLSearchParams()
  const entries =
    searchParams instanceof URLSearchParams ? [...searchParams] : Object.entries(searchParams)
  for (const [key, value] of entries)
    if (/^utm_/i.test(key))
      for (const one of Array.isArray(value) ? value : [value])
        if (one !== undefined) query.append(key, one)
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** Name of the tracker's `data-before-send` function. */
export const BEFORE_SEND = 'umamiBeforeSend'

export function activeAnalytics(
  config: Partial<Pick<SiteConfig, 'analytics'>>,
  nodeEnv: string | undefined,
): Analytics | null {
  return nodeEnv === 'production' ? (config.analytics ?? null) : null
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Pattern of the private pages (null: none): the order tracking and access pages, from their
 * configured templates, and the templates of `analytics.privatePaths`. In a template, `{locale}`
 * is any of the site's languages and `*` (or the order `{reference}`) one segment of the address;
 * each template also covers the pages below it.
 */
/** What the private pages are read from: the site's languages, its order pages, its own list. */
/** What the list of private pages is made of (the orders module's pages and `analytics.privatePaths`). */
export interface PrivateConfig {
  identity: { locales: string[] }
  modules: { orders?: { trackingPath: string; accessPath: string } | undefined }
  analytics?: { privatePaths?: string[] | undefined } | null | undefined
}

const templatesOf = (config: PrivateConfig) => [
  ...(config.modules.orders
    ? [config.modules.orders.trackingPath, config.modules.orders.accessPath]
    : []),
  ...(config.analytics?.privatePaths ?? []),
]

export function privatePaths(config: PrivateConfig): RegExp | null {
  const templates = templatesOf(config)
  if (templates.length === 0) return null
  const locale = `(?:${config.identity.locales.map(escape).join('|')})`
  const paths = templates.map((template) =>
    escape(template)
      .replace(/\\\{locale\\\}/g, locale)
      .replace(/\\\{reference\\\}|\\\*/g, '[^/]+'),
  )
  return new RegExp(`^(?:${paths.join('|')})(?:/|$)`)
}

/** The filter, as an inline script (ES2017, run before the deferred tracker). */
export function beforeSendScript(privatePattern: RegExp | null): string {
  const pattern = privatePattern ? `new RegExp(${JSON.stringify(privatePattern.source)})` : 'null'
  return `window.${BEFORE_SEND}=function(){var p=${pattern};function clean(v){if(!v)return v;var u;try{u=new URL(v,location.href)}catch(e){return ""}if(p&&p.test(u.pathname))return null;var q=new URLSearchParams();u.searchParams.forEach(function(x,k){if(/^utm_/i.test(k))q.append(k,x)});u.search=q.toString();u.hash="";return v.charAt(0)==="/"?u.pathname+u.search:u.href}return function(t,d){if(!d||!("url" in d))return d;var url=clean(d.url);if(url===null)return null;var r=clean(d.referrer);return Object.assign({},d,{url:url,referrer:r===null?"":r})}}();`
}

/** Props of the two script tags of the public layout (null when analytics is off). */
export function analyticsScripts({
  analytics,
  nonce,
  domain,
  privatePattern,
}: {
  analytics: Analytics | null
  nonce: string | undefined
  /** The site's domain: copies served elsewhere (previews, local builds) send nothing. */
  domain: string
  privatePattern: RegExp | null
}) {
  if (!analytics) return null
  return [
    { nonce, dangerouslySetInnerHTML: { __html: beforeSendScript(privatePattern) } },
    {
      defer: true,
      nonce,
      src: `${analytics.host}/script.js`,
      'data-website-id': analytics.websiteId,
      'data-domains': `${domain},www.${domain}`,
      'data-do-not-track': 'true',
      'data-before-send': BEFORE_SEND,
    },
  ] as const
}

/**
 * Revenue (Umami's Revenue and Attribution reports): after a completed payment, the order page
 * sends one event with the amount and currency, from the browser so that Umami ties it to the
 * visit and its source (utm_*, referrer). Nothing else about the order: the address becomes the
 * locale's home (the order page is private) and the referrer (the payment page) is dropped.
 */
export const PURCHASE_EVENT = 'purchase'

export interface Purchase {
  locale: string
  amountCents: number
  currency: string
}

type Payload = Record<string, unknown>

export function purchaseEvent(props: Payload, { locale, amountCents, currency }: Purchase) {
  return {
    ...props,
    url: `/${locale}`,
    referrer: '',
    name: PURCHASE_EVENT,
    data: { revenue: amountCents / 100, currency },
  }
}

interface PurchaseWindow {
  umami?: { track: (payload: (props: Payload) => Payload) => unknown } | undefined
  localStorage: Pick<Storage, 'getItem' | 'setItem'>
}

/**
 * Sends the purchase once per browser: a reload of the order page, or its link opened again, does
 * not count it twice. 'no-tracker': the tracker is not loaded yet (or is blocked, or Do Not Track
 * left it out); the caller may try again.
 */
export function reportPurchase(
  window: PurchaseWindow,
  reference: string,
  purchase: Purchase,
): 'sent' | 'already' | 'no-tracker' {
  const key = `${PURCHASE_EVENT}:${reference}`
  const storage = {
    get: () => {
      try {
        return window.localStorage.getItem(key)
      } catch {
        return null
      }
    },
    set: () => {
      try {
        window.localStorage.setItem(key, '1')
      } catch {
        // Private window or storage blocked: sent anyway, at worst counted twice on reload.
      }
    },
  }
  if (storage.get()) return 'already'
  if (!window.umami) return 'no-tracker'
  window.umami.track((props) => purchaseEvent(props, purchase))
  storage.set()
  return 'sent'
}

/**
 * A path as the logs may keep it (error logs, CSP reports): on a private page, every segment past
 * the fixed start of its template (before its first `*` or `{reference}`) becomes `REDACTED`, a
 * token, a key or an order reference alike; any other path unchanged. The same list as the
 * audience measurement's (`privatePaths`): one list of the pages whose address carries a secret.
 */
export function redactPrivatePath(path: string, config: PrivateConfig): string {
  const locale = `(?:${config.identity.locales.map(escape).join('|')})`
  for (const template of templatesOf(config)) {
    const fixed = template.split(/\*|\{reference\}/)[0]?.replace(/\/$/, '') ?? template
    const start = new RegExp(`^${escape(fixed).replace(/\\\{locale\\\}/g, locale)}(?=/|$)`)
    const kept = start.exec(path)?.[0]
    if (kept === undefined) continue
    const rest = path.slice(kept.length).split('/').filter(Boolean)
    return [kept, ...rest.map(() => 'REDACTED')].join('/')
  }
  return path
}
