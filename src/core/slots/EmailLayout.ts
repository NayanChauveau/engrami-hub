import type { EmailLayout } from '@/core/email/layout'

/**
 * Default of the `@slot/EmailLayout` slot: none, so every email keeps the kit's layout
 * (src/core/email/layout.ts, coloured by the `email` setting of site.config.json). A site whose
 * mockups draw its emails otherwise writes src/site/slots/EmailLayout.ts, exporting `emailLayout`:
 * a function of the email's document, the brand and the theme, returning the HTML. It may reuse the
 * kit's helpers (`escapeHtml`, `kitEmailLayout` for a kind it does not redraw). The plain-text part
 * stays the kit's (`renderEmailText`). src/payload.config.ts hands it to the core.
 */
export const emailLayout: EmailLayout | null = null
