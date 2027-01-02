// The contract of the `@slot/AccountSections` slot: what the site's own receives (refonte du kit, K6b-2:
// the default view is the site's, src/site/slots/AccountSections.tsx; this stays the kit's, without a look).
import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'

/** How one of « Mon compte »'s buttons looks: the starter's button variants. */
export interface AccountButtonLook {
  variant?: 'default' | 'outline' | 'link' | 'destructive'
  /** A danger tone on a quiet button (`link`). */
  danger?: boolean
}

/**
 * How « Mon compte » draws its own controls, as plain data (the page passes it to the browser):
 * each button's variant, the attributes a site's design system reads on every control, and the
 * site's class for the deletion's intro. Nothing set: the starter's look.
 */
export interface AccountLook {
  /** Added to every button of the page (a design system's hook, such as `data-ds`). */
  attributes?: Readonly<Record<string, string>>
  signOut?: AccountButtonLook
  signOutEverywhere?: AccountButtonLook
  /** « Fermer » on a session of « Sessions ouvertes » (CPT-104). */
  closeSession?: AccountButtonLook
  /** « Supprimer » on a passkey, its confirmation, and « Annuler » (CPT-104). */
  removePasskey?: AccountButtonLook
  removePasskeyConfirm?: AccountButtonLook
  passkeyCancel?: AccountButtonLook
  /** « Ajouter une passkey », and « Continuer » once its code is typed (CPT-101). */
  addPasskey?: AccountButtonLook
  passkeyContinue?: AccountButtonLook
  deleteStart?: AccountButtonLook
  deleteConfirm?: AccountButtonLook
  deleteCancel?: AccountButtonLook
  /**
   * Added to the page's own notices, by tone (a design system's hook, such as `data-ds` and its
   * tone): the deletion's email sent, a failed action. None by default.
   */
  notices?: {
    info?: Readonly<Record<string, string>>
    error?: Readonly<Record<string, string>>
  }
  /** The class of the sentence that says what the deletion erases. */
  introClassName?: string
  /** The class of the help under « Connexion »'s buttons. */
  hintClassName?: string
  /** The class of the sentence that says which address is signed in. None by default. */
  signedInClassName?: string
  /** The site's own words for some of the controls, by language. */
  labels?: Partial<Record<Locale, { signOut?: string }>>
}

export interface AccountSectionsProps {
  locale: Locale
  /**
   * What the site's modules know of the account (`artist: true`…), to show only what applies to
   * it. Empty on a site whose modules say nothing.
   */
  facts: Readonly<Record<string, string | number | boolean>>
  /** « Connexion »: signing out here or on every device, drawn by the accounts module. */
  sessions: ReactNode
  /** « Supprimer mon compte », drawn by the accounts module. */
  deletion: ReactNode
}
