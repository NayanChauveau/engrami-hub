import type { PriceStyle } from './money'

/**
 * An email as content: what it says, in which order, with which links. Built by the use cases
 * (orders' notifications, the accounts emails, a site's own modules); rendered to HTML and plain
 * text by the shared layout (src/core/email/layout.ts), never here. Every email of the site has the same look.
 */
export interface EmailLink {
  label: string
  url: string
}
export interface EmailImage {
  /** An absolute https address, readable without a session (mail clients fetch it). */
  url: string
  alt: string
}
export interface EmailSection {
  /** A picture above the section's heading, the section's full width. HTML only: none by default. */
  image?: EmailImage
  heading?: string
  rows?: (readonly [string, string])[]
  /** The last row is the total: shown in bold above a rule. */
  totalRow?: boolean
  lines?: string[]
}
export interface EmailDocument {
  locale: 'fr' | 'en'
  /** Short text shown by mail clients next to the subject. */
  preheader: string
  /** Small capitals under the wordmark; empty for none. */
  eyebrow: string
  /** The page title, and the heading unless an item carries it. */
  title: string
  /** A larger heading (« Vendu ! »). */
  titleLarge?: boolean
  /** The article's picture, full width under the wordmark. HTML only. */
  image?: EmailImage
  /** The article as a label: who made it, its title (instead of the heading), one line of detail. */
  item?: { by: string; title: string; meta: string }
  greeting?: string
  intro: string
  /** A one-time code, in large type. */
  code?: string
  /** A framed summary: a thumbnail, a small label, a title and one line. */
  card?: { image?: EmailImage; label: string; title: string; meta: string }
  sections: EmailSection[]
  action?: EmailLink & { note?: string; variant?: 'primary' | 'secondary' }
  /**
   * A second answer, under the action, for an email that asks one of two things (« C'est bien moi »
   * / « Ce n'est pas moi »): always drawn as a quiet, outlined button (K8b). Only with `action`.
   */
  secondAction?: EmailLink
  notes: { text: string; link?: EmailLink }[]
  closing?: string
  signature?: EmailLink
}

/** The site as an email names it: signature and header. */
export interface EmailBrand {
  name: string
  domain: string
  /** How its amounts are written (`prices.style` of site.config.json); absent: `intl`. */
  prices?: PriceStyle
}

/** A file joined to an email (a ticket's PDF, a receipt): its name, its type, its bytes. */
export interface EmailAttachment {
  filename: string
  contentType: string
  content: Uint8Array
}
