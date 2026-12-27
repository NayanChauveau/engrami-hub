import { messages as coreMessages } from '@/core/i18n/messages'

/** Engrami's own interface texts, FR and EN: the shared header and footer (the homepage's are in home-content.ts). */
export const siteMessages = {
  fr: {
    catalogue: 'Catalogue',
    publish: 'Publier un deck',
    guide: 'Guide',
    signIn: 'Connexion',
    account: 'Compte',
    followed: 'Decks suivis',
    myDecks: 'Espace auteur',
    signOut: 'Déconnexion',
    signOutFailed: 'La déconnexion a échoué. Réessayez.',
    accountMenu: 'menu du compte',
    menu: 'Menu',
    openSource: 'open source',
    footerNavigation: 'Liens du pied de page',
    githubAddon: 'engrami sur GitHub',
    githubHub: 'engrami-hub sur GitHub',
    philosophy: 'Notre philosophie',
    maintenanceText: 'Engrami ouvre ici dans quelques jours. Merci de votre patience.',
    /** Between the two parts of an address shown before hydration (anti-spam): « bonjour (arobase) engrami.app ». */
    emailAt: 'arobase',
  },
  en: {
    catalogue: 'Catalogue',
    publish: 'Publish a deck',
    guide: 'Guide',
    signIn: 'Sign in',
    account: 'Account',
    followed: 'Followed decks',
    myDecks: 'Author space',
    signOut: 'Sign out',
    signOutFailed: 'Signing out failed. Please try again.',
    accountMenu: 'account menu',
    menu: 'Menu',
    openSource: 'open source',
    footerNavigation: 'Footer links',
    githubAddon: 'engrami on GitHub',
    githubHub: 'engrami-hub on GitHub',
    philosophy: 'Our philosophy',
    maintenanceText: 'Engrami opens here in a few days. Thank you for your patience.',
    emailAt: 'at',
  },
} as const

/** Core and site texts together, for the site's pages. */
export const messages = {
  fr: { ...coreMessages.fr, ...siteMessages.fr },
  en: { ...coreMessages.en, ...siteMessages.en },
} as const
