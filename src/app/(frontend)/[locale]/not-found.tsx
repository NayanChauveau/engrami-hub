import Link from 'next/link'
import { headers } from 'next/headers'
import { messages } from '@/site/messages'
import { LOCALE_HEADER } from '@/proxy'
import { site } from '@/core/site'
import { NotFoundFrame } from '@slot/NotFoundFrame'

// Rendered on the server so unknown URLs answer a real 404; not-found has no params, the proxy passes the language.
export default async function NotFound() {
  const locale = (await headers()).get(LOCALE_HEADER) === 'en' ? 'en' : 'fr'
  const t = messages[locale]
  // The page's title is the 404's own, outside its frame: a site's frame that composes its page
  // from `parts` (src/site/slots/NotFoundFrame.tsx) never draws `children`, and kept no title.
  return (
    <>
      <title>{`${t.notFound} | ${site.identity.displayName}`}</title>
      <NotFoundFrame
        locale={locale}
        parts={{
          siteName: site.identity.displayName,
          title: t.notFound,
          text: t.notFoundText,
          back: { href: `/${locale}`, label: t.back },
        }}
      >
        <p className="eyebrow">{site.identity.displayName} · 404</p>
        <h1>{t.notFound}</h1>
        <p>{t.notFoundText}</p>
        <Link className="text-link" href={`/${locale}`}>
          <span aria-hidden="true">← </span>
          {t.back}
        </Link>
      </NotFoundFrame>
    </>
  )
}
