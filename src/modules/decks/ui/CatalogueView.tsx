import { SearchIcon } from 'lucide-react'
import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { FieldDescription } from '@ds/primitives/field'
import { Input } from '@ds/primitives/input'
import { Label } from '@ds/primitives/label'
import { NativeSelect, NativeSelectOption } from '@ds/primitives/native-select'
import { CATALOGUE_SORTS, type CataloguePage, type CatalogueSort } from '../application/catalogue'
import { SIZE_BUCKETS } from '../application/catalogue-index'
import { catalogueMessages } from '../catalogue-messages'
import type { TagSlug } from '../domain/tags'
import { authorSpacePath, cataloguePath, tagPath } from '../paths'
import { CatalogueDeckCard } from './components/CatalogueDeckCard'
import { languageAutonym } from './format'

/** The language filters: the page's own language first, then the others by their name. */
function filterOrder(locale: Locale, languages: readonly string[]): string[] {
  const own = languages.filter((code) => code === locale)
  const others = languages
    .filter((code) => code !== locale)
    .sort((a, b) => languageAutonym(a).localeCompare(languageAutonym(b), locale))
  return [...own, ...others]
}

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
const pill = `inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-5 text-sm font-semibold transition ${focus}`
const primary = `${pill} bg-primary text-primary-foreground shadow-[var(--shadow-card)] hover:brightness-110`
const ghost = `${pill} border border-border bg-card text-foreground hover:text-brand`
const chip = `inline-flex min-h-9 max-w-full items-center rounded-full border px-3.5 text-sm font-medium wrap-anywhere transition ${focus}`
const chipOn = `${chip} border-primary bg-primary text-primary-foreground`
const chipOff = `${chip} border-border bg-card text-foreground hover:text-brand`
const panel =
  'flex flex-col items-center gap-3 rounded-[var(--radius)] border border-dashed border-border bg-card px-6 py-10 text-center'
const fieldBox = 'flex min-w-0 flex-col gap-2'

/** What a link of the page changes, the rest of the request kept. */
interface Over {
  tags?: readonly TagSlug[]
  language?: string
  after?: string
  before?: string
}

/**
 * The catalogue's page from a use case result (spec 2026-12-25-catalogue-at-scale, « Pages »): a
 * big search, the most followed tags as chips, language pills, the filters (tags, language,
 * licence, size) and the sort, a grid of deck cards with their tags, « previous / next » cursors
 * and the empty states. With `tag`, the same page under the tag's own address, headed by its
 * label. Plain links and a GET form: everything works without JavaScript. `now` dates the cards'
 * « il y a … ».
 */
export function CatalogueView({
  locale,
  result,
  tag,
  now,
}: {
  locale: Locale
  result: CataloguePage
  /** The tag page's tag: its address replaces the catalogue's, its label heads the page. */
  tag?: { slug: TagSlug; label: string } | undefined
  now: Date
}) {
  const t = catalogueMessages[locale].catalogue
  const base = tag ? tagPath(locale, tag.slug) : cataloguePath(locale)
  // The tag page's own tag is its address, never a parameter or a field.
  const filterTags = result.tags.filter((slug) => slug !== tag?.slug)
  const href = (over: Over) => {
    const search = new URLSearchParams()
    const language = over.language ?? result.language
    if (result.query) search.set('q', result.query)
    for (const slug of over.tags ?? filterTags) search.append('tag', slug)
    if (language) search.set('lang', language)
    if (result.license) search.set('license', result.license)
    if (result.size) search.set('size', result.size)
    if (result.sort !== 'relevant') search.set('sort', result.sort)
    if (over.after) search.set('after', over.after)
    if (over.before) search.set('before', over.before)
    const text = search.toString()
    return text ? `${base}?${text}` : base
  }
  const filtered = Boolean(filterTags.length || result.license || result.size)
  const searching = Boolean(result.query || result.language || filtered || tag)
  const emptyCatalogue = result.total === 0 && !searching
  const languages = filterOrder(locale, result.languages)

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 px-6 py-10 sm:py-14">
      {tag ? (
        <header className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            <Link href={cataloguePath(locale)} className={`hover:text-brand ${focus}`}>
              {catalogueMessages[locale].deck.catalogueCrumb}
            </Link>
            <span aria-hidden="true"> › </span>
            <span>{t.tagEyebrow}</span>
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-balance wrap-anywhere sm:text-4xl">
            {tag.label}
          </h1>
          <p className="max-w-2xl text-muted-foreground">{t.tagIntro}</p>
        </header>
      ) : (
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">{t.title}</h1>
          <p className="max-w-2xl text-muted-foreground">{t.intro}</p>
        </header>
      )}

      <form role="search" action={base} method="get" className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="catalogue-q" className="sr-only">
            {t.searchLabel}
          </Label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="catalogue-q"
                name="q"
                type="search"
                defaultValue={result.query}
                maxLength={100}
                placeholder={t.searchPlaceholder}
                className="h-13 rounded-xl bg-card pr-4 pl-12 text-base shadow-[var(--shadow-card)] md:text-base dark:bg-card"
              />
            </div>
            {filterTags.map((slug) => (
              <Input key={slug} type="hidden" name="tag" value={slug} />
            ))}
            <Button type="submit" className="h-13 rounded-full px-6 font-semibold">
              {t.submit}
            </Button>
          </div>
        </div>

        {result.topTags.length > 0 ? (
          <nav aria-label={t.topTags} className="min-w-0">
            <ul className="flex flex-wrap gap-2">
              {result.topTags.map((top) => {
                const active = result.tags.includes(top.slug)
                return (
                  <li key={top.slug} className="max-w-full">
                    <Link
                      href={tagPath(locale, top.slug)}
                      aria-current={active ? 'page' : undefined}
                      className={active ? chipOn : chipOff}
                    >
                      {top.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {result.languages.length > 0 ? (
            <nav aria-label={t.languageFilter} className="min-w-0">
              <ul className="flex flex-wrap gap-2">
                <li>
                  <Link
                    href={href({ language: '' })}
                    aria-current={result.language ? undefined : 'page'}
                    className={result.language ? chipOff : chipOn}
                  >
                    {t.anyLanguage}
                  </Link>
                </li>
                {languages.map((code) => {
                  const active = result.language === code
                  return (
                    <li key={code}>
                      <Link
                        href={href({ language: code })}
                        lang={code}
                        aria-current={active ? 'page' : undefined}
                        className={active ? chipOn : chipOff}
                      >
                        {languageAutonym(code)}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </nav>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Label htmlFor="catalogue-sort" className="font-normal text-muted-foreground">
              {t.sortLabel}
            </Label>
            <NativeSelect
              id="catalogue-sort"
              name="sort"
              defaultValue={result.sort}
              className="[&_select]:rounded-full [&_select]:bg-card"
            >
              {CATALOGUE_SORTS.map((sort: CatalogueSort) => (
                <NativeSelectOption key={sort} value={sort}>
                  {t.sorts[sort]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>

        {/* Open by itself once a filter is set; a native disclosure, no script needed. */}
        <details open={filtered || undefined} className="rounded-xl border border-border bg-card">
          <summary
            className={`flex min-h-11 cursor-pointer items-center rounded-xl px-4 text-sm font-semibold ${focus}`}
          >
            {t.filters}
          </summary>
          <div className="grid min-w-0 gap-4 border-t border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className={fieldBox}>
              <Label htmlFor="catalogue-tag">{t.addTag}</Label>
              {filterTags.length > 0 ? (
                <ul aria-label={t.tagsLabel} className="flex flex-wrap gap-1.5">
                  {filterTags.map((slug) => (
                    <li key={slug} className="max-w-full">
                      <Link
                        href={href({ tags: filterTags.filter((other) => other !== slug) })}
                        aria-label={t.removeTag(slug)}
                        className={`${chipOn} min-h-8 gap-1.5 px-3`}
                      >
                        {slug}
                        <span aria-hidden="true">×</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Input
                id="catalogue-tag"
                name="tag"
                type="text"
                maxLength={40}
                autoComplete="off"
                aria-describedby="catalogue-tag-hint"
              />
              <FieldDescription id="catalogue-tag-hint">{t.addTagHint}</FieldDescription>
            </div>
            <div className={fieldBox}>
              <Label htmlFor="catalogue-lang">{t.languageLabel}</Label>
              <NativeSelect id="catalogue-lang" name="lang" defaultValue={result.language}>
                <NativeSelectOption value="">{t.anyLanguage}</NativeSelectOption>
                {languages.map((code) => (
                  <NativeSelectOption key={code} value={code} lang={code}>
                    {languageAutonym(code)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <div className={fieldBox}>
              <Label htmlFor="catalogue-license">{t.licenseLabel}</Label>
              <Input
                id="catalogue-license"
                name="license"
                type="text"
                maxLength={64}
                defaultValue={result.license ?? ''}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="catalogue-license-hint"
              />
              <FieldDescription id="catalogue-license-hint">{t.licenseHint}</FieldDescription>
            </div>
            <div className={fieldBox}>
              <Label htmlFor="catalogue-size">{t.sizeLabel}</Label>
              <NativeSelect id="catalogue-size" name="size" defaultValue={result.size ?? ''}>
                <NativeSelectOption value="">{t.anySize}</NativeSelectOption>
                {SIZE_BUCKETS.map((size) => (
                  <NativeSelectOption key={size} value={size}>
                    {t.sizes[size]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
        </details>
      </form>

      <section aria-labelledby="catalogue-results" className="flex flex-col gap-5">
        {emptyCatalogue ? null : (
          <h2
            id="catalogue-results"
            data-testid="catalogue-total"
            className="text-base font-semibold"
          >
            {result.capped ? t.overCap : t.results(result.total)}
          </h2>
        )}

        {emptyCatalogue ? (
          <div className={panel}>
            <h2
              id="catalogue-results"
              data-testid="catalogue-total"
              className="text-lg font-semibold"
            >
              {t.emptyCatalogue}
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">{t.emptyCatalogueText}</p>
            <Link href={authorSpacePath(locale)} className={`${primary} mt-2`}>
              {t.publishFirst}
            </Link>
          </div>
        ) : result.total === 0 ? (
          <div className={panel}>
            <p className="max-w-md text-muted-foreground">{t.noResultText}</p>
            <Link href={cataloguePath(locale)} className={`${ghost} mt-2`}>
              {t.clear}
            </Link>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {result.decks.map((deck) => (
              <li key={`${deck.handle}/${deck.deckId}`} className="grid min-w-0">
                <CatalogueDeckCard locale={locale} deck={deck} now={now} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {result.capped ? <p className="text-sm text-muted-foreground">{t.capped}</p> : null}

      {result.previous || result.next ? (
        <nav aria-label={t.pagination} className="flex flex-wrap items-center justify-center gap-3">
          {result.previous ? (
            <Link href={href({ before: result.previous })} className={ghost} rel="prev">
              <span aria-hidden="true">←</span>
              {t.previous}
            </Link>
          ) : null}
          {result.next ? (
            <Link href={href({ after: result.next })} className={ghost} rel="next">
              {t.next}
              <span aria-hidden="true">→</span>
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  )
}
