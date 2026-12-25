import type { AdminLink } from '@/core/admin/links'

/**
 * The administration menu as a site wants it: its groups in display order, those shown closed until
 * the administrator opens them, and, by slug, where the starter's entries go and what they are
 * called there (a site never edits a starter file to rename « Commandes »). A site declares it in
 * src/site/slots/admin-menu.ts; `buildSiteConfig` follows it and tests/admin-navigation.test.ts
 * checks the site's own (every visible entry in a declared group, groups in this order).
 */
export interface AdminMenu {
  groups: readonly string[]
  /** Closed in the menu until the administrator opens them (set at their next sign-in). */
  closed?: readonly string[]
  /**
   * By slug, in menu order inside each group: an entry listed here comes before the unlisted ones
   * of its group, in the order of this list. The other fields replace the entry's own.
   */
  entries?: Readonly<Record<string, AdminEntry>>
  /**
   * The site's own administration pages (a route under /admin), at the end of the menu, after the
   * groups. Shown to every administrator who sees the menu: each page checks its own access.
   */
  links?: readonly AdminLink[]
}

export interface AdminEntry {
  group?: string
  /** A global's name, or a collection's plural. */
  label?: string
  /** A collection's singular. */
  singular?: string
  description?: string
  defaultColumns?: readonly string[]
}

/**
 * The starter's groups. Sites set `admin.group` with these exact strings, or with their own groups
 * declared in their menu.
 */
export const ADMIN_GROUPS = ['Commandes', 'Boutique', 'Site', 'Comptes', 'Technique'] as const

export type AdminGroup = (typeof ADMIN_GROUPS)[number]

/**
 * The menu of a site that declares none: the starter's groups, all open as Payload shows them. A
 * site closes some (« Technique ») in its own menu, src/site/slots/admin-menu.ts.
 */
export const DEFAULT_ADMIN_MENU: AdminMenu = { groups: ADMIN_GROUPS }

/** Position of a group in the menu; entities without a declared group go last. */
export function adminGroupRank(group: unknown, menu: AdminMenu = DEFAULT_ADMIN_MENU): number {
  const index = (menu.groups as readonly unknown[]).indexOf(group)
  return index === -1 ? menu.groups.length : index
}

/**
 * Stable sort by menu group, then by the menu's order of entries inside a group; unlisted entries
 * keep their declaration order, after the listed ones.
 */
export function sortByAdminGroup<T extends { slug?: string; admin?: { group?: unknown } }>(
  entities: readonly T[],
  menu: AdminMenu = DEFAULT_ADMIN_MENU,
): T[] {
  const listed = Object.keys(menu.entries ?? {})
  const entryRank = (slug: string | undefined) => {
    const index = slug === undefined ? -1 : listed.indexOf(slug)
    return index === -1 ? listed.length : index
  }
  return entities
    .map((entity, index) => ({ entity, index }))
    .sort(
      (a, b) =>
        adminGroupRank(a.entity.admin?.group, menu) - adminGroupRank(b.entity.admin?.group, menu) ||
        entryRank(a.entity.slug) - entryRank(b.entity.slug) ||
        a.index - b.index,
    )
    .map(({ entity }) => entity)
}

interface Placeable {
  slug: string
  admin?: Record<string, unknown>
  labels?: Record<string, unknown>
  label?: unknown
}

/** The menu's group, name, description and columns for an entry it lists; others unchanged. */
export function placeInMenu<T extends Placeable>(
  entity: T,
  kind: 'collection' | 'global',
  menu: AdminMenu,
): T {
  const entry = menu.entries?.[entity.slug]
  if (!entry) return entity
  const admin = {
    ...entity.admin,
    ...(entry.group === undefined ? {} : { group: entry.group }),
    ...(entry.description === undefined ? {} : { description: entry.description }),
    ...(entry.defaultColumns === undefined ? {} : { defaultColumns: [...entry.defaultColumns] }),
  }
  if (kind === 'global')
    return { ...entity, admin, ...(entry.label === undefined ? {} : { label: entry.label }) }
  return {
    ...entity,
    admin,
    labels: {
      ...entity.labels,
      // Payload derives both names from the slug only when `labels` is absent altogether.
      singular: entry.singular ?? entity.labels?.['singular'] ?? entry.label ?? entity.slug,
      ...(entry.label === undefined ? {} : { plural: entry.label }),
    },
  }
}

/** The API tab of a document is for developers: hidden unless an entity says otherwise. */
export function withoutApiTab<
  T extends { admin?: { hideAPIURL?: boolean } & Record<string, unknown> },
>(entity: T): T {
  return { ...entity, admin: { hideAPIURL: true, ...entity.admin } }
}

/** Renders a collection's description above its list only (components/ListDescription.tsx). */
export const LIST_DESCRIPTION = '/core/admin/components/ListDescription#ListDescription'

interface Polishable {
  admin?: Record<string, unknown> & { description?: unknown; components?: Record<string, unknown> }
  versions?: unknown
}

/**
 * A collection's description explains its list (« Recherche par référence… »); Payload repeats it
 * above every document, where it reads as noise. Kept in the list only, unless the collection
 * brings its own Description component.
 */
export function descriptionInListOnly<T extends Polishable>(collection: T): T {
  const admin = collection.admin
  if (!admin?.description || admin.components?.['Description']) return collection
  return {
    ...collection,
    admin: { ...admin, components: { ...admin.components, Description: LIST_DESCRIPTION } },
  }
}

/**
 * The document tabs: with the API tab hidden, « Éditer » would stand alone under every title. It
 * shows only beside a versions tab.
 */
export function withoutLoneEditTab<T extends Polishable>(entity: T): T {
  const admin = entity.admin ?? {}
  const components = (admin.components ?? {}) as { views?: { edit?: Record<string, unknown> } }
  const edit = components.views?.edit ?? {}
  const current = (edit['default'] ?? {}) as { tab?: Record<string, unknown> }
  if (current.tab?.['condition']) return entity
  return {
    ...entity,
    admin: {
      ...admin,
      components: {
        ...components,
        views: {
          ...components.views,
          edit: {
            ...edit,
            default: {
              ...current,
              tab: { ...current.tab, condition: () => Boolean(entity.versions) },
            },
          },
        },
      },
    },
  }
}

/** « 26 nov. 2026, 10:42 », or « 26 nov. 2026 » for a calendar day: the list format, in forms. */
export const DATE_DISPLAY = 'd MMM yyyy, HH:mm'
export const DAY_DISPLAY = 'd MMM yyyy'

interface FieldLike {
  type?: string
  admin?: Record<string, unknown> & { date?: Record<string, unknown> }
  fields?: FieldLike[]
  tabs?: { fields?: FieldLike[] | undefined }[]
  blocks?: { fields?: FieldLike[] | undefined }[]
}

const frenchDate = (field: FieldLike): FieldLike => {
  const nested = {
    ...(field.fields ? { fields: field.fields.map(frenchDate) } : {}),
    ...(field.tabs
      ? { tabs: field.tabs.map((tab) => ({ ...tab, fields: tab.fields?.map(frenchDate) })) }
      : {}),
    ...(field.blocks
      ? {
          blocks: field.blocks.map((block) => ({
            ...block,
            fields: block.fields?.map(frenchDate),
          })),
        }
      : {}),
  }
  if (field.type !== 'date' || field.admin?.date?.['displayFormat']) return { ...field, ...nested }
  const dayOnly = field.admin?.date?.['pickerAppearance'] === 'dayOnly'
  return {
    ...field,
    ...nested,
    admin: {
      ...field.admin,
      date: { ...field.admin?.date, displayFormat: dayOnly ? DAY_DISPLAY : DATE_DISPLAY },
    },
  }
}

/**
 * Date fields of forms in French order (`admin.dateFormat` only reaches the lists): Payload's
 * picker otherwise shows « 11/26/2026 ». A field with its own displayFormat keeps it.
 */
export function withFrenchDates<T extends { fields?: unknown[] }>(entity: T): T {
  if (!entity.fields) return entity
  return { ...entity, fields: (entity.fields as FieldLike[]).map(frenchDate) }
}
