import { textes } from '@/core/i18n/textes'
import { accountMessages } from '../messages'

/**
 * Engrami's words on its account pages (its own views, src/modules/accounts/site/): the kit's
 * texts (../messages.ts), with what the hub says otherwise or adds. Its sign-in page says that the
 * account is created at the first sign-in and how to use another address; its account page has a
 * navigation (« Compte », « Guide » and the decks module's pages); signing out « everywhere »
 * closes the web sessions only (the Anki add-on keeps its device); a deletion keeps the published
 * decks under the handle; a failed Google sign-in offers the e-mail link.
 */
const engrami = textes({
  fr: {
    signIn: {
      firstTime: 'Pas encore de compte ? Il est créé à votre première connexion.',
      sentTitle: 'Vérifiez votre boîte mail',
      otherAddress: 'Utiliser une autre adresse',
    },
    account: {
      linksLabel: 'Pages de votre compte',
      nav: { account: 'Compte', guide: 'Guide' },
      signOutEverywhere: 'Fermer toutes mes sessions web',
      signOutEverywhereHint:
        'Ferme vos sessions sur ce site dans tous vos navigateurs. Les applications connectées à votre compte ne sont pas concernées.',
      deleteIntro: (contact: string) =>
        `La suppression est définitive : votre compte et les données qui y sont liées sont effacés. Les decks que vous avez publiés restent disponibles sous votre pseudo, marqué « compte supprimé », et vous pouvez en demander le retrait à ${contact}.`,
    },
    deleted: {
      body: 'Votre compte a bien été supprimé. Les decks que vous avez publiés restent disponibles sous votre pseudo.',
    },
    // Engrami sends a sign-in link, not a code.
    providers: { failedHint: 'Réessayez, ou recevez un lien de connexion par e-mail.' },
  },
  en: {
    signIn: {
      firstTime: 'No account yet? It is created the first time you sign in.',
      sentTitle: 'Check your inbox',
      otherAddress: 'Use another address',
    },
    account: {
      linksLabel: 'Your account pages',
      nav: { account: 'Account', guide: 'Guide' },
      signOutEverywhere: 'Sign out of every browser',
      signOutEverywhereHint:
        'Ends your sessions on this site in every browser. Apps connected to your account are not affected.',
      deleteIntro: (contact: string) =>
        `Deletion is final: your account and the data linked to it are erased. The decks you published stay available under your handle, marked “account deleted”, and you can ask for their removal at ${contact}.`,
    },
    deleted: {
      body: 'Your account has been deleted. The decks you published stay available under your handle.',
    },
    // Engrami sends a sign-in link, not a code.
    providers: { failedHint: 'Try again, or get a sign-in link by email.' },
  },
})

const forLocale = <L extends 'fr' | 'en'>(locale: L) => ({
  ...accountMessages[locale],
  signIn: { ...accountMessages[locale].signIn, ...engrami[locale].signIn },
  account: { ...accountMessages[locale].account, ...engrami[locale].account },
  deleted: { ...accountMessages[locale].deleted, ...engrami[locale].deleted },
  providers: { ...accountMessages[locale].providers, ...engrami[locale].providers },
})

/** The account pages' texts, FR and EN: the kit's, with Engrami's own. */
export const siteAccountMessages = { fr: forLocale('fr'), en: forLocale('en') }
