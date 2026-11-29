import AuthorizeDevicePage, {
  type AuthorizePageProps,
} from '@/modules/decks/ui/AuthorizeDevicePage'
import { authorizeDevicePath } from '@/modules/decks/paths'
import { PublicShell } from '@/site/PublicShell'
export { generateMetadata } from '@/modules/decks/ui/AuthorizeDevicePage'
export default async function Page(props: AuthorizePageProps) {
  const { locale } = await props.params
  const raw = (await props.searchParams).code
  const code = typeof raw === 'string' && raw.length <= 40 ? raw : undefined
  return (
    <PublicShell
      locale={locale}
      paths={{ fr: authorizeDevicePath('fr', code), en: authorizeDevicePath('en', code) }}
    >
      <AuthorizeDevicePage {...props} />
    </PublicShell>
  )
}
