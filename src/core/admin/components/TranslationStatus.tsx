import type { UIFieldServerProps } from 'payload'
import { locales } from '@/core/i18n/locales'
import { site } from '@/core/site'
import { TranslationRefresh } from './TranslationRefresh'
import { missingTranslations, type TranslationEntity } from '@/core/i18n/translation-status'

type Props = Pick<UIFieldServerProps, 'payload' | 'id'> & {
  user?: UIFieldServerProps['user'] | null
  entity: TranslationEntity
}
export async function TranslationStatus({ payload, user, id, entity }: Props) {
  if (!user || (entity === 'media' && !id)) return null
  const english = locales.filter((locale) => locale !== site.identity.defaultLocale)
  const missing = (
    await Promise.all(
      english.map(async (locale) => {
        const options = {
          locale,
          fallbackLocale: false as const,
          overrideAccess: false,
          user,
          depth: 0,
        }
        const data =
          entity === 'media'
            ? id
              ? await payload.findByID({ ...options, collection: 'media', id })
              : {}
            : await payload.findGlobal({ ...options, slug: entity })
        return missingTranslations(entity, data)
      }),
    )
  ).flat()
  return (
    <>
      <TranslationRefresh />
      {missing.length ? (
        <aside
          role="status"
          style={{
            margin: '0 0 20px',
            padding: '12px 16px',
            background: 'var(--theme-warning-100)',
            border: '1px solid var(--theme-warning-500)',
            borderRadius: 4,
            color: 'var(--theme-warning-900, var(--theme-text))',
            fontSize: 13,
          }}
        >
          <strong>Traduction anglaise incomplète : {missing.join(', ')}.</strong> Sans traduction,
          le site affiche le texte français.
        </aside>
      ) : null}
    </>
  )
}
