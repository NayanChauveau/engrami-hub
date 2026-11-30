import type { Field, GlobalConfig } from 'payload'
import { translationStatusField } from '@/core/payload/fields/translation-status'
import { adminOnly, publicRead } from '@/core/payload/access'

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

export const LegalPages: GlobalConfig = {
  slug: 'legal-pages',
  label: 'Pages légales',
  access: { read: publicRead, update: adminOnly },
  // Public read without a session: excluded from the payload-totp wrapper (writes stay wrapped).
  custom: { totp: { disableAccessWrapper: { read: true } } },
  admin: {
    description: 'Textes publics : mentions légales, conditions d’utilisation et confidentialité.',
  },
  fields: [
    translationStatusField('legal-pages'),
    page('legalNotice', 'Mentions légales'),
    page('terms', 'Conditions d’utilisation', [
      {
        name: 'version',
        label: 'Version des conditions',
        type: 'text',
        required: true,
        defaultValue: 'brouillon',
        maxLength: 40,
        admin: {
          description: 'À changer à chaque modification des conditions (par exemple la date).',
        },
      },
    ]),
    page('privacy', 'Politique de confidentialité'),
  ],
}
