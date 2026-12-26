export { sitemapIndex as GET } from '@/modules/decks/adapters/http/sitemap-routes'
// Read at request time: indexing is switched by the deployment, not by a rebuild.
export const dynamic = 'force-dynamic'
