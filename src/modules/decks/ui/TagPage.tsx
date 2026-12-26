import { notFound, permanentRedirect } from 'next/navigation'
import { cache } from 'react'
import type { CatalogueParams } from '../application/catalogue'
import { catalogueMessages } from '../catalogue-messages'
import { tagPath } from '../paths'
import { tagPage } from '../server'
import { CatalogueView } from './CatalogueView'
import { param, publicMetadata, publicPage } from './public-shell'
import { sitePayload } from './session'

type Query = Record<string, string | string[] | undefined>

interface Props {
  params: Promise<{ locale: string; slug: string }>
  searchParams: Promise<Query>
}

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

const filters = (query: Query, locale: string): CatalogueParams => ({
  q: param(query['q']),
  tags: query['tag'],
  lang: param(query['lang']),
  license: param(query['license']),
  size: param(query['size']),
  sort: param(query['sort']),
  after: param(query['after']),
  before: param(query['before']),
  locale,
})

/** One request's tag page, shared by the metadata and the page (keyed by the query's text). */
const loadOnce = cache(async (locale: string, slug: string, key: string) =>
  tagPage(await sitePayload(), { ...filters(JSON.parse(key) as Query, locale), slug }),
)
const load = (locale: string, slug: string, query: Query) =>
  loadOnce(locale, slug, JSON.stringify(query))

export async function generateMetadata({ params, searchParams }: Props) {
  const { locale, slug } = await params
  const query = await searchParams
  return publicMetadata(locale, async (locale) => {
    const t = catalogueMessages[locale].catalogue
    const page = await load(locale, decode(slug), query)
    if (page.kind !== 'tag')
      return { title: catalogueMessages[locale].deck.missingTitle, indexable: false }
    return {
      title: t.tagTitle(page.tag.label),
      description: t.tagDescription(page.tag.label),
      paths: { fr: tagPath('fr', page.tag.slug), en: tagPath('en', page.tag.slug) },
      indexable: true,
    }
  })
}

/** The query string as it came, for a redirect that keeps the visitor's filters. */
function queryString(query: Query): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query))
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value])
      search.append(key, one)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/**
 * A tag's page: the catalogue filtered on the tag (drawn by CatalogueView), under the tag's own
 * address, headed by its label and its deck count. A merged tag's address moves for good (308) to
 * its target's, the filters kept; a banned or unknown tag is not found.
 */
export default async function TagPage({ params, searchParams }: Props) {
  const { locale, slug } = await params
  return publicPage(locale, async (locale) => {
    const query = await searchParams
    const result = await load(locale, decode(slug), query)
    if (result.kind === 'redirect')
      permanentRedirect(`${tagPath(locale, result.slug)}${queryString(query)}`)
    if (result.kind === 'missing') notFound()
    return <CatalogueView locale={locale} result={result.page} tag={result.tag} now={new Date()} />
  })
}
