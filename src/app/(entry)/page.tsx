import { redirect } from 'next/navigation'
import { campaignQuery } from '@/core/http/analytics'

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** `/` leads to the first language, keeping a campaign's utm_* for the audience measurement. */
export default async function Home({ searchParams }: Props) {
  redirect(`/fr${campaignQuery(await searchParams)}`)
}
