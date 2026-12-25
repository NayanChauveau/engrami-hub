import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { isLocale } from '@/core/i18n/locales'
import { robots } from '@/core/http/seo'
import { stageAccess } from '@/core/http/stage-access'
import { stageAccessState } from '@/core/http/stage-access-page'
import { StageAccessPage } from '@slot/StageAccessPage'

export const metadata: Metadata = { robots: robots(false) }

interface Props {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/**
 * The access page of a preproduction stage (src/core/http/stage-access.ts). It exists only there:
 * production and local work answer 404.
 */
export default async function AccessPage({ params, searchParams }: Props) {
  const { locale } = await params
  if (!isLocale(locale) || !stageAccess(process.env)) notFound()
  return <StageAccessPage {...stageAccessState(locale, await searchParams)} />
}
