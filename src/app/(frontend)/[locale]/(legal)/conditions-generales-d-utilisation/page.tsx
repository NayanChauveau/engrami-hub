import { legalPage } from '../legal-page'

export const dynamic = 'force-dynamic'
const { generateMetadata, Page } = legalPage('terms', 'conditions-generales-d-utilisation')
export { generateMetadata }
export default Page
