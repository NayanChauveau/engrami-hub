import type { Field, GlobalBeforeChangeHook, GlobalConfig } from 'payload'
import { translationStatusField } from '@/core/payload/fields/translation-status'
import { adminOnly, serverOrVerifiedAdmin } from '@/core/payload/access'
import { termsKind, termsLabels } from '@/core/i18n/legal'

const page = (name: string, label: string, extra: Field[] = []): Field => ({
  name,
  label,
  type: 'group',
  fields: [
    { name: 'title', label: 'Titre', type: 'text', required: true, localized: true },
    { name: 'body', label: 'Texte', type: 'richText', localized: true },
    ...extra,
  ],
})

/** « 2026-11-26 14:05 », Paris time: the version a changed text of the terms gets. */
export function termsVersionAt(date: Date): string {
  const part = (type: string, parts: Intl.DateTimeFormatPart[]) =>
    parts.find((entry) => entry.type === type)?.value ?? ''
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  return `${part('year', parts)}-${part('month', parts)}-${part('day', parts)} ${part('hour', parts)}:${part('minute', parts)}`
}

interface Terms {
  title?: unknown
  body?: unknown
  version?: unknown
}

/**
 * Each order records the version of the terms it accepted: a changed title or text saved from the
 * administration gets a new version by itself, so it cannot be forgotten. A save without a signed-in
 * user (a migration, a script) keeps the version it sets, and a version changed by the save too.
 */
const versionChangedTerms: GlobalBeforeChangeHook = ({ data, originalDoc, req }) => {
  const next = data as { terms?: Terms }
  const terms = next.terms
  const before = (originalDoc as { terms?: Terms } | undefined)?.terms
  if (!req.user || !terms || !before) return next
  const changed =
    JSON.stringify(terms.title ?? null) !== JSON.stringify(before.title ?? null) ||
    JSON.stringify(terms.body ?? null) !== JSON.stringify(before.body ?? null)
  if (changed && (terms.version === undefined || terms.version === before.version))
    terms.version = termsVersionAt(new Date())
  return next
}

export const LegalPages: GlobalConfig = {
  slug: 'legal-pages',
  label: 'Pages légales',
  // The pages show the texts; the API does not serve them to visitors, since they hold the
  // publisher's contact address as typed. Reads checked by serverOrVerifiedAdmin, so excluded
  // from the payload-totp wrapper (writes stay wrapped).
  access: { read: serverOrVerifiedAdmin, update: adminOnly },
  custom: { totp: { disableAccessWrapper: { read: true } } },
  admin: {
    group: 'Site',
    description:
      'Les textes affichés en pied de page du site. Faites valider toute modification des conditions générales de vente avant de l’enregistrer.',
  },
  hooks: { beforeChange: [versionChangedTerms] },
  fields: [
    translationStatusField('legal-pages'),
    page('legalNotice', 'Mentions légales'),
    page('terms', termsLabels[termsKind].fr, [
      {
        name: 'version',
        label: 'Version des CGV',
        type: 'text',
        required: true,
        defaultValue: 'brouillon',
        maxLength: 40,
        admin: {
          readOnly: true,
          description:
            'Mise à jour toute seule quand le titre ou le texte des CGV change (date et heure). Elle est enregistrée avec chaque commande.',
        },
      },
    ]),
    page('privacy', 'Politique de confidentialité'),
  ],
}
