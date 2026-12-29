import { ValidationError } from 'payload'
import type { GlobalBeforeChangeHook, GlobalConfig, Payload, PayloadRequest } from 'payload'
import { translationStatusField } from '@/core/payload/fields/translation-status'
import {
  adminOnly,
  isAdmin,
  isVerifiedAdmin,
  publicRead,
  serverOrVerifiedAdmin,
  testerListProblem,
  tidyTesterList,
} from '@/core/payload/access'
import { extensionsOf } from '@/core/modules/resolve'
import { site, type SiteConfig } from '@/core/site'
import { forgetSiteSettings } from '@/core/http/site-settings-cache'

/**
 * What a module adds to the site settings (extension `site-settings`): the reason the site cannot
 * leave maintenance yet, or null. The core never imports the module that gives it.
 */
export interface SiteSettingsExtension {
  openingRefusal(environment: NodeJS.ProcessEnv): string | null
}

function isSiteSettingsExtension(value: unknown): value is SiteSettingsExtension {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'openingRefusal') === 'function'
  )
}

/** The reasons, given by the modules, that keep the site from opening. */
export function openingRefusals(
  extensions: readonly SiteSettingsExtension[],
  environment: NodeJS.ProcessEnv,
): string[] {
  return extensions.flatMap((extension) => extension.openingRefusal(environment) ?? [])
}

/**
 * The reasons that keep the site from opening, when the site asks the modules for them
 * (`maintenance.openingChecks` of site.config.json); none otherwise, as before that setting.
 */
export function unreadyOpening(
  config: Pick<Partial<SiteConfig>, 'maintenance'>,
  extensions: readonly SiteSettingsExtension[],
  environment: NodeJS.ProcessEnv,
): string[] {
  return config.maintenance?.openingChecks === true ? openingRefusals(extensions, environment) : []
}

/** The reasons that keep this site from opening now, read from its modules and its environment. */
export function currentOpeningRefusals(payload: Payload): string[] {
  const extensions = extensionsOf(payload, 'site-settings', isSiteSettingsExtension)
  return unreadyOpening(site, extensions, process.env)
}

/**
 * Whether visitors see the site: the maintenance box unticked, and no module refusing the opening
 * now. The box guards only the moment it is unticked; a deploy that puts Stripe back in test mode
 * afterwards (or loses STRIPE_MODE, which falls back to test) closes the site again, until it is
 * fixed (audit M4, 3 December 2026). A site without `maintenance.openingChecks` has no refusal.
 */
export function openToPublic(
  maintenance: boolean | null | undefined,
  refusals: readonly string[],
): boolean {
  return maintenance === false && refusals.length === 0
}

/**
 * The reasons to show above the maintenance box: the box is unticked, yet a module refuses the
 * opening now, so visitors see the maintenance page (`openToPublic`). None when the box is ticked
 * or nothing is refused, so a site without `maintenance.openingChecks` never shows them.
 */
export function closedDespiteUntickedBox(
  maintenance: boolean | null | undefined,
  refusals: readonly string[],
): string[] {
  return maintenance === false ? [...refusals] : []
}

/** The help of the maintenance box: it speaks of a refused opening only where there can be one. */
export function maintenanceDescription(openingChecks: boolean): string {
  const base =
    'Coché : les visiteurs voient une page « Bientôt disponible » et ne peuvent pas commander. Les personnes connectées à cette administration voient le vrai site, pour le tester. Décocher pour ouvrir le site au public'
  return openingChecks ? `${base} : refusé tant que les paiements sont en mode test.` : `${base}.`
}

/**
 * Unticking maintenance opens the site to the public: refused, with the reason on the field, while
 * a module says the site is not ready (Stripe still in test mode, for example), if the site asked
 * for these checks. Nothing is saved.
 */
const refuseUnreadyOpening: GlobalBeforeChangeHook = ({ data, originalDoc, req }) => {
  const settings = data as Record<string, unknown>
  const opening =
    settings['maintenance'] === false &&
    Reflect.get((originalDoc ?? {}) as object, 'maintenance') !== false
  if (!opening) return settings
  const refusals = currentOpeningRefusals(req.payload)
  if (refusals.length > 0)
    throw new ValidationError({
      global: 'site-settings',
      errors: refusals.map((message) => ({ message, path: 'maintenance' })),
      req,
    })
  return settings
}
export const SiteSettings: GlobalConfig = {
  slug: 'site-settings',
  // The site's opening first, then what the site says about itself (a site's menu may rename it,
  // « Mise en ligne » for instance: src/site/slots/admin-menu.ts).
  label: 'Réglages du site',
  access: { read: publicRead, update: adminOnly },
  // Public read without a session: excluded from the payload-totp wrapper (writes stay wrapped).
  custom: { totp: { disableAccessWrapper: { read: true } } },
  // Saved: the maintenance's next reading takes the new settings at once (site-settings-cache).
  hooks: { beforeChange: [refuseUnreadyOpening], afterChange: [forgetSiteSettings] },
  admin: {
    group: 'Site',
    description:
      'En haut, l’ouverture du site au public. Dessous, ce que le site affiche de lui-même.',
  },
  fields: [
    translationStatusField('site-settings'),
    {
      // Above the box: why the site stays closed while the box is unticked (rule MNT-006).
      name: 'openingRefused',
      type: 'ui',
      admin: {
        components: { Field: '/core/admin/components/OpeningRefused#OpeningRefused' },
      },
    },
    {
      name: 'maintenance',
      label: 'Site en maintenance',
      type: 'checkbox',
      defaultValue: true,
      admin: {
        description: maintenanceDescription(site.maintenance?.openingChecks === true),
      },
    },
    {
      // Private, unlike the rest of this global: only an administrator past the second factor reads
      // it (the public read of the global leaves it out). The maintenance gate reads it on the server.
      name: 'maintenanceTesters',
      label: 'Comptes de test',
      type: 'textarea',
      access: { read: ({ req }) => isVerifiedAdmin(req) },
      // Typed freely; checked and tidied only when saved (one address per line, lower case).
      validate: (value: string | null | undefined) => testerListProblem(value),
      hooks: { beforeChange: [({ value }) => tidyTesterList(value as string | null | undefined)] },
      admin: {
        condition: (data) => data['maintenance'] === true,
        // The wrong line stays named after a refused save, even when a late answer of the form
        // marks the field valid again (erreur-comptes-test-cote-client).
        components: { afterInput: ['/core/admin/components/TesterListProblem#TesterListProblem'] },
        description:
          'Pendant la maintenance, ces comptes utilisent le vrai site et l’app, pour les essayer avant l’ouverture. Une adresse email par ligne, celle avec laquelle la personne se connecte. Seuls les administrateurs voient cette liste.',
      },
    },
    {
      name: 'publicInformation',
      type: 'ui',
      admin: {
        components: {
          Field: {
            path: '/core/admin/components/SectionTitle#SectionTitle',
            clientProps: {
              title: 'Informations publiques',
              text: 'Ces champs sont publics : ne pas y saisir de secrets.',
            },
          },
        },
      },
    },
    { name: 'siteName', label: 'Nom du site', type: 'text', required: true },
    {
      // Shown on the pages (src/core/ui/ContactEmail.tsx), never served by the public API.
      name: 'contactEmail',
      label: 'Email public de contact',
      type: 'email',
      access: { read: serverOrVerifiedAdmin },
    },
    {
      // K8c: the one address the site writes to its team; never public, though these settings are.
      name: 'teamEmail',
      label: 'Email de l’équipe',
      type: 'email',
      access: { read: ({ req }) => isAdmin(req) },
      admin: {
        description:
          'Facultatif, jamais affiché aux visiteurs. Reçoit les alertes du site : chaque commande payée, et ce que les modules du site disent à l’équipe.',
      },
    },
    { name: 'footerText', label: 'Pied de page', type: 'textarea', localized: true },
    {
      name: 'favicon',
      label: 'Icône du site (favicon)',
      type: 'upload',
      relationTo: 'media',
      admin: { description: 'Choisir une image PNG carrée, de préférence 32 × 32 ou 64 × 64 px.' },
    },
    {
      name: 'priceMention',
      label: 'Mention fiscale des prix',
      type: 'text',
      localized: true,
      maxLength: 200,
      admin: {
        description:
          'Affichée sous les prix et dans le récapitulatif de commande. En franchise de TVA : « TVA non applicable, art. 293 B du CGI ». Laisser vide pour ne rien afficher.',
      },
    },
  ],
}

/**
 * K8c: the team's address, the only place it is read: the site settings' `teamEmail`. Orders (a paid
 * order) and a site's own modules (alerts to the team) ask here, in the caller's transaction when
 * it gives its request. Null when the site has none.
 */
export async function teamAddress(payload: Payload, req?: PayloadRequest): Promise<string | null> {
  const settings: unknown = await payload.findGlobal({
    slug: 'site-settings',
    depth: 0,
    ...(req ? { req } : {}),
  })
  const value: unknown =
    typeof settings === 'object' && settings !== null ? Reflect.get(settings, 'teamEmail') : null
  return typeof value === 'string' && value !== '' ? value : null
}
