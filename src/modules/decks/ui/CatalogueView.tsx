import { SearchIcon, SlidersHorizontalIcon } from 'lucide-react'
import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import { Button, buttonVariants } from '@ds/primitives/button'
import { cn } from '@ds/primitives/utils'
import { FieldDescription } from '@ds/primitives/field'
import { Input } from '@ds/primitives/input'
import { Label } from '@ds/primitives/label'
import {
  CATALOGUE_SORTS,
  MAX_TAG_FILTERS,
  type CataloguePage,
  type CatalogueSort,
} from '../application/catalogue'
import { SIZE_BUCKETS, type SizeBucket } from '../application/catalogue-index'
import { catalogueMessages } from '../catalogue-messages'
import type { TagSlug } from '../domain/tags'
import { authorSpacePath, cataloguePath, tagPath } from '../paths'
import { CatalogueDeckCard } from './components/CatalogueDeckCard'
import { languageAutonym } from './format'
import { LinkMenu } from './LinkMenu'
import { menuButton, menuFocus } from './menu-styles'
import { TagSearch } from './TagSearch'

/** The language filters: the page's own language first, then the others by their name. */
function filterOrder(locale: Locale, languages: readonly string[]): string[] {
  const own = languages.filter((code) => code === locale)
  const others = languages
    .filter((code) => code !== locale)
    .sort((a, b) => languageAutonym(a).localeCompare(languageAutonym(b), locale))
  return [...own, ...others]
}

const focus = menuFocus
// Links dressed as the design system's buttons, at the controls' height (44 px).
const primary = cn(buttonVariants({ size: 'lg' }))
const ghost = cn(buttonVariants({ variant: 'outline', size: 'lg' }))
const chip = `inline-flex min-h-9 max-w-full items-center rounded-label border px-3 text-sm font-medium wrap-anywhere transition ${focus}`
const chipOn = `${chip} border-primary bg-primary text-primary-foreground`
const panel =
  'flex flex-col items-center gap-3 rounded-[var(--radius)] border border-dashed border-border bg-card px-6 py-10 text-center'
const fieldBox = 'flex min-w-0 flex-col gap-2'

/** What a link of the page changes, the rest of the request kept. */
interface Over {
  tags?: readonly TagSlug[]
  language?: string
  size?: SizeBucket | ''
  sort?: CatalogueSort
  after?: string
  before?: string
}

/**
 * The catalogue's page from a use case result (spec 2026-12-25-catalogue-at-scale, « Pages »): a
 * big search, language pills, the sort menu, the filters (a tag search, language, size), a grid of
 * deck cards with their tags, « previous / next » cursors and the empty states. With `tag`, the
 * same page under the tag's own address, headed by its label. Plain links and a GET form:
 * everything works without JavaScript. `now` dates the cards' « il y a … ». A `license=` of the
 * address still filters and is kept, but the page offers no field for it.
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
  const chosen = result.tags
    .map((slug, index) => ({ slug, label: result.tagLabels[index] ?? slug }))
    .filter((one) => one.slug !== tag?.slug)
  const href = (over: Over) => {
    const search = new URLSearchParams()
    const language = over.language ?? result.language
    if (result.query) search.set('q', result.query)
    for (const slug of over.tags ?? filterTags) search.append('tag', slug)
    if (language) search.set('lang', language)
    if (result.license) search.set('license', result.license)
    const size = over.size ?? result.size
    if (size) search.set('size', size)
    const sort = over.sort ?? result.sort
    if (sort !== 'relevant') search.set('sort', sort)
    if (over.after) search.set('after', over.after)
    if (over.before) search.set('before', over.before)
    const text = search.toString()
    return text ? `${base}?${text}` : base
  }
  // The filters the panel sets: its button counts them, and the panel opens by itself with any.
  const active = chosen.length + (result.language ? 1 : 0) + (result.size ? 1 : 0)
  const filtered = Boolean(active || result.license)
  const searching = Boolean(result.query || filtered || tag)
  const unfiltered = (() => {
    const search = new URLSearchParams()
    if (result.query) search.set('q', result.query)
    if (result.sort !== 'relevant') search.set('sort', result.sort)
    const text = search.toString()
    return text ? `${base}?${text}` : base
  })()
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
                className="bg-card pr-4 pl-11 text-base md:text-base dark:bg-card"
              />
            </div>
            {filterTags.map((slug) => (
              <Input key={slug} type="hidden" name="tag" value={slug} />
            ))}
            {result.license ? <Input type="hidden" name="license" value={result.license} /> : null}
            {result.language ? <Input type="hidden" name="lang" value={result.language} /> : null}
            {result.size ? <Input type="hidden" name="size" value={result.size} /> : null}
            {result.sort !== 'relevant' ? (
              <Input type="hidden" name="sort" value={result.sort} />
            ) : null}
            <Button type="submit" size="lg">
              {t.submit}
            </Button>
          </div>
        </div>

        {/*
          The filters' button opens the panel under the whole row: a checkbox styled as a button, so
          it works without JavaScript; the panel opens by itself once a filter is set.
        */}
        <div className="group/filters flex flex-col gap-3">
          <Input
            id="catalogue-filters"
            type="checkbox"
            defaultChecked={filtered}
            aria-controls="catalogue-filters-panel"
            className="peer sr-only size-px min-w-0 p-0"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Label
              htmlFor="catalogue-filters"
              className={`${menuButton} font-semibold group-has-[#catalogue-filters:checked]/filters:border-primary group-has-[#catalogue-filters:focus-visible]/filters:border-ring group-has-[#catalogue-filters:focus-visible]/filters:ring-3 group-has-[#catalogue-filters:focus-visible]/filters:ring-ring/50`}
            >
              <SlidersHorizontalIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              {t.filters}
              {active > 0 ? (
                <span className="inline-flex min-w-5 items-center justify-center rounded-label bg-primary px-1.5 text-xs leading-5 text-primary-foreground">
                  <span className="sr-only">, </span>
                  {active}
                </span>
              ) : null}
            </Label>
            <LinkMenu
              label={t.sortLabel}
              current={t.sorts[result.sort]}
              items={CATALOGUE_SORTS.map((sort: CatalogueSort) => ({
                key: sort,
                label: t.sorts[sort],
                href: href({ sort }),
                active: sort === result.sort,
              }))}
            />
          </div>
          <div
            id="catalogue-filters-panel"
            className="hidden rounded-lg border border-border bg-card group-has-[#catalogue-filters:checked]/filters:block"
          >
            <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 p-4 lg:grid-cols-[2fr_1fr_1fr] lg:gap-x-4">
              <div className={`${fieldBox} col-span-2 lg:col-span-1`}>
                <Label htmlFor="catalogue-tag">{t.addTag}</Label>
                {chosen.length > 0 ? (
                  <ul aria-label={t.tagsLabel} className="flex flex-wrap gap-1.5">
                    {chosen.map((one) => (
                      <li key={one.slug} className="max-w-full">
                        <Link
                          href={href({ tags: filterTags.filter((other) => other !== one.slug) })}
                          aria-label={t.removeTag(one.label)}
                          className={`${chipOn} min-h-8 gap-1.5 px-3`}
                        >
                          {one.label}
                          <span aria-hidden="true">×</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <TagSearch
                  id="catalogue-tag"
                  label={t.tagSuggestions}
                  describedBy="catalogue-tag-hint"
                  taken={result.tags}
                  disabled={result.tags.length >= MAX_TAG_FILTERS}
                />
                <FieldDescription id="catalogue-tag-hint">
                  {result.tags.length >= MAX_TAG_FILTERS
                    ? t.tagsFull(MAX_TAG_FILTERS)
                    : t.addTagHint}
                </FieldDescription>
              </div>
              <div className={fieldBox}>
                <span aria-hidden="true" className="text-sm leading-none font-medium select-none">
                  {t.languageLabel}
                </span>
                <LinkMenu
                  label={t.languageLabel}
                  hideLabel
                  wide
                  current={result.language ? languageAutonym(result.language) : t.anyShort}
                  items={[
                    {
                      key: '',
                      label: t.anyLanguage,
                      href: href({ language: '' }),
                      active: !result.language,
                    },
                    ...languages.map((code) => ({
                      key: code,
                      label: languageAutonym(code),
                      lang: code,
                      href: href({ language: code }),
                      active: result.language === code,
                    })),
                  ]}
                />
              </div>
              <div className={fieldBox}>
                <span aria-hidden="true" className="text-sm leading-none font-medium select-none">
                  {t.sizeLabel}
                </span>
                <LinkMenu
                  label={t.sizeLabel}
                  hideLabel
                  wide
                  alignEnd
                  current={result.size ? t.sizesShort[result.size] : t.anyShort}
                  items={[
                    { key: '', label: t.anySize, href: href({ size: '' }), active: !result.size },
                    ...SIZE_BUCKETS.map((size) => ({
                      key: size,
                      label: t.sizes[size],
                      href: href({ size }),
                      active: result.size === size,
                    })),
                  ]}
                />
              </div>
            </div>
            {active > 0 ? (
              <div className="flex justify-end border-t border-border px-4 py-3">
                <Link
                  href={unfiltered}
                  className={`text-sm font-semibold text-brand hover:underline ${focus}`}
                >
                  {t.clearFilters}
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </form>

      <section aria-labelledby="catalogue-results" className="flex flex-col gap-5">
        {emptyCatalogue ? null : (
          <h2
            id="catalogue-results"
            data-testid="catalogue-total"
            className="text-base font-semibold"
          >
            {t.results(result.total)}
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
