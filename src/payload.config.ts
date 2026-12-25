import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { buildSiteConfig } from './core/payload/config'
import { SiteContent } from './site/SiteContent'
import { modules } from './modules'
import { adminMenu } from '@slot/admin-menu'
import { emailLayout } from '@slot/EmailLayout'
import { configureEmailLayout } from './core/email/layout'

// The site's email layout (src/site/slots/EmailLayout.ts), or the kit's when it has none.
configureEmailLayout(emailLayout)

// The site's Payload configuration: the core plus the modules registered in src/modules/index.ts,
// with the site's administration menu (src/site/slots/admin-menu.ts, or the starter's default).
export default buildSiteConfig({
  modules,
  globals: [SiteContent],
  menu: adminMenu,
  baseDir: path.dirname(fileURLToPath(import.meta.url)),
})
