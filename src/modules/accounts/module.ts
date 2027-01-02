import type { SiteModule } from '@/core/modules/types'
import { isAdmin } from '@/core/payload/access'
import { customersCollection } from './adapters/payload/Customers'
import { reviewAccountGlobal } from './review-account'
import { reviewAccountOn } from './review-account-switch'
import { site } from '@/core/site'
import { emailPreviews } from './email-previews'
import {
  adminDeletion,
  closeAccountSessions,
  getAuth,
  realMoney,
  reviewSecret,
  sweepOrphans,
} from './server'

/** Visitor accounts in Payload; the site's administrators read and delete them. */
export const Customers = customersCollection({ isAdmin, getAuth, deletion: adminDeletion })

/** The review account of a store (Apple's App Review): one address, a fixed code drawn here. */
export const ReviewAccount = reviewAccountGlobal({
  secret: () => reviewSecret(),
  realMoney: (payload) => realMoney(payload),
  closeSessions: closeAccountSessions,
})

/** Visitor accounts: Better Auth in its own `auth` schema, bridged to Payload by this module. */
export const accountsModule: SiteModule = {
  name: 'accounts',
  dependsOn: [],
  collections: [Customers],
  // Only for a site that asks for it (modules.accounts.reviewAccount of site.config.json).
  globals: reviewAccountOn(site) ? [ReviewAccount] : [],
  // Slug, queue and schedule kept as they are: a renamed queue would strand the job already
  // scheduled in production.
  tasks: [
    {
      // Customers whose Better Auth user is gone: what an interrupted deletion leaves behind.
      slug: 'accounts-orphan-sweep',
      retries: 2,
      schedule: [{ cron: '17 * * * *', queue: 'accounts' }],
      handler: async ({ req }) => {
        await sweepOrphans(req.payload)
        return { output: {} }
      },
    },
  ],
  queues: ['accounts'],
  // Only this module reads it: a site without accounts never needs it.
  secrets: ['BETTER_AUTH_SECRET'],
  migrations: [
    '20261125_150000_accounts_auth_schema',
    '20261125_151000_accounts_customers',
    '20261125_152000_accounts_orphan_sweep',
    '20261203_185432_accounts_review_account',
    '20261208_120100_accounts_customer_email_index',
    '20261230_210000_accounts_devices',
    '20270101_090000_accounts_passkeys',
  ],
  emailPreviews,
  routes: [
    'src/app/(frontend)/api/auth/[...all]/route.ts',
    'src/app/(frontend)/[locale]/compte/page.tsx',
    'src/app/(frontend)/[locale]/compte/connexion/page.tsx',
    'src/app/(frontend)/[locale]/compte/supprime/page.tsx',
  ],
  files: [
    'tests/accounts.test.ts',
    'tests/accounts.deletion-guard.test.ts',
    'tests/accounts.creation.test.ts',
    'tests/accounts.sign-in.test.ts',
    'tests/accounts.sessions.test.ts',
    'tests/accounts.devices.test.ts',
    'tests/accounts.devices.ui.test.tsx',
    'tests/accounts.step-up.test.ts',
    'tests/accounts.passkeys.test.ts',
    'tests/accounts.methods.test.ts',
    'tests/support/sign-in-method-contract.ts',
    'tests/support/code-sign-in.ts',
    'tests/accounts.google.test.ts',
    'tests/accounts.apple.test.ts',
    'tests/accounts.integration.ts',
    'tests/accounts.http.ts',
    'tests/accounts-admin.http.ts',
    'tests/accounts.ui.test.tsx',
    'tests/e2e/accounts.spec.ts',
  ],
}
