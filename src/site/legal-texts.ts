import type { Payload, PayloadRequest } from 'payload'
import type { LegalPageKey } from '@/core/i18n/legal'
import type { Locale } from '@/core/i18n/locales'
import { legalPlaceholders } from './legal-placeholders'

/** A paragraph, or a section heading (`{ h }`). */
export type LegalBlock = string | { h: string }

const CONTACT = 'bonjour@engrami.app'
/** The version of the terms these texts are (shown on the page, kept with what refers to them). */
export const LEGAL_TEXTS_VERSION = '2026-12-30'
const HOST_FR =
  'Hostinger International Ltd., 61 Lordou Vironos Street, 6023 Larnaca, Chypre. Le serveur est situé à Paris (France).'
const HOST_EN =
  'Hostinger International Ltd., 61 Lordou Vironos Street, 6023 Larnaca, Cyprus. The server is located in Paris (France).'

type LegalTexts = Record<Locale, Record<LegalPageKey, { title: string; body: LegalBlock[] }>>

/**
 * Engrami's legal texts (spec 2026-11-30-pre-launch-ux-review, points 1 and 2): a free hub with
 * visitor accounts, connected Anki devices and decks published by their authors. Identity given by
 * the owner: a non-professional publisher, Nayan Chauveau; host Hostinger (as for the owner's other
 * sites). The migration `20261130_200000_legal_texts` loads them over untouched placeholders only.
 * These are the texts of 2026-11-30, kept to recognise a page that still holds them (see
 * `replacePlaceholderLegalPages`); `reviewsLegalTexts`, `keptDecksLegalTexts`, `statsLegalTexts`, `googleLegalTexts`, `tagsLegalTexts`, `analyticsLegalTexts`, `reportsLegalTexts`, `errorTrackingLegalTexts` and `suggestionsLegalTexts` build on them.
 */
export const previousLegalTexts: LegalTexts = {
  fr: {
    legalNotice: {
      title: 'Mentions légales',
      body: [
        { h: 'Éditeur' },
        `Engrami (engrami.app) est édité par Nayan Chauveau, à titre non professionnel. Contact : ${CONTACT}.`,
        'Conformément à l’article 6, III, 2 de la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l’économie numérique, l’éditeur, personne physique non professionnelle, a communiqué ses coordonnées personnelles à l’hébergeur.',
        'Directeur de la publication : Nayan Chauveau.',
        { h: 'Hébergeur' },
        HOST_FR,
        { h: 'Contenus' },
        'Les decks présentés sur Engrami sont publiés par leurs auteurs, sous la licence que chacun indique sur la page du deck. Le code d’Engrami est open source.',
        `Pour signaler un contenu illicite ou demander le retrait d’un deck, écrivez à ${CONTACT} en indiquant l’adresse de la page concernée et la raison de votre demande.`,
      ],
    },
    terms: {
      title: 'Conditions d’utilisation',
      body: [
        { h: 'Objet' },
        'Engrami est un service gratuit qui permet de partager des decks Anki et de les recevoir à jour dans Anki. Les présentes conditions s’appliquent à toute utilisation du site engrami.app et de l’extension Engrami. Utiliser le service vaut acceptation de ces conditions.',
        { h: 'Accès au service' },
        'Le catalogue est consultable sans compte. Le service est fourni gratuitement, sans garantie de disponibilité : il peut être interrompu, notamment pour maintenance, ou modifié à tout moment.',
        { h: 'Compte' },
        'Un compte se crée et s’ouvre avec un lien de connexion envoyé par e-mail ; il n’y a pas de mot de passe. Vous êtes responsable de l’accès à votre boîte de réception. Vous pouvez supprimer votre compte à tout moment depuis la page Compte.',
        'Un Anki relié à votre compte (« appareil connecté ») installe et met à jour les decks que vous suivez. Vous pouvez déconnecter un appareil à tout moment depuis la page Appareils connectés.',
        { h: 'Decks publiés par les auteurs' },
        'Chaque auteur publie ses decks sous sa responsabilité. En publiant, il garantit disposer des droits nécessaires sur leur contenu (textes, images, sons) et choisit la licence sous laquelle il les partage.',
        'L’auteur autorise Engrami, gratuitement et pour la durée de la publication, à héberger ses decks, à les afficher et à les distribuer aux utilisateurs du service, dans la mesure nécessaire à son fonctionnement. Il peut demander le retrait d’un deck à tout moment.',
        'Il est interdit de publier un contenu illicite, portant atteinte aux droits d’autrui (droit d’auteur, vie privée…), haineux, ou sans rapport avec l’apprentissage.',
        { h: 'Modération' },
        'La première version d’un nouveau deck est relue avant d’apparaître dans le catalogue. Engrami peut masquer ou retirer un deck, ou supprimer un compte, qui ne respecte pas ces conditions ou dont le contenu est signalé comme illicite. La raison d’un masquage est indiquée à l’auteur.',
        `Tout contenu peut être signalé à ${CONTACT}.`,
        { h: 'Responsabilité' },
        'Les decks sont fournis en l’état, par leurs auteurs : Engrami ne garantit pas l’exactitude de leur contenu. L’extension modifie votre collection Anki pour installer et mettre à jour les decks suivis ; il vous appartient de garder des sauvegardes de votre collection, comme Anki le propose.',
        { h: 'Évolution des conditions' },
        'Ces conditions peuvent évoluer ; la version en vigueur est celle publiée sur cette page. Elles sont soumises au droit français.',
        { h: 'Contact' },
        `Pour toute question : ${CONTACT}.`,
      ],
    },
    privacy: {
      title: 'Politique de confidentialité',
      body: [
        { h: 'Responsable du traitement' },
        `Nayan Chauveau, éditeur d’Engrami. Contact : ${CONTACT}.`,
        { h: 'Données traitées' },
        'Compte : votre adresse e-mail, pour créer le compte et vous envoyer les liens de connexion, et les sessions ouvertes dans votre navigateur.',
        'Appareils connectés : le nom de chaque Anki relié à votre compte et la date de sa dernière utilisation. Le jeton qui lui permet d’accéder au compte n’est conservé que sous une forme chiffrée irréversible.',
        'Decks suivis : la liste des éditions que vous suivez, pour les installer dans votre Anki.',
        'Auteurs : votre pseudo, qui est public, et les decks que vous publiez. Les jetons de publication ne sont conservés que sous une forme chiffrée irréversible.',
        'Journaux techniques : le serveur enregistre les requêtes reçues (adresse IP, page demandée, date) pour la sécurité et le bon fonctionnement du service.',
        'Engrami n’utilise ni mesure d’audience, ni publicité, ni cookie de suivi. Les seuls cookies sont ceux nécessaires à la connexion.',
        { h: 'Finalités et bases légales' },
        'Ces données servent uniquement à fournir le service décrit dans les conditions d’utilisation (exécution du contrat) et à en assurer la sécurité (intérêt légitime). Elles ne sont ni vendues ni cédées.',
        { h: 'Durées de conservation' },
        'Les données du compte, des appareils connectés et des suivis sont conservées tant que le compte existe et effacées à sa suppression. Un appareil déconnecté perd aussitôt son accès. Les journaux techniques sont conservés au plus un an. Les sauvegardes du serveur sont effacées au fil de leur rotation.',
        { h: 'Destinataires' },
        'Les données ne sont accessibles qu’à l’éditeur. Elles sont hébergées par Hostinger International Ltd., en France ; les e-mails sont envoyés par la messagerie Hostinger. Aucune donnée n’est transférée hors de l’Union européenne.',
        { h: 'Vos droits' },
        `Vous disposez d’un droit d’accès, de rectification, d’effacement, de limitation, d’opposition et de portabilité de vos données. Vous pouvez supprimer votre compte vous-même depuis la page Compte, ou écrire à ${CONTACT} ; une réponse vous est apportée dans un délai d’un mois.`,
        'Vous pouvez aussi adresser une réclamation à la CNIL (www.cnil.fr).',
      ],
    },
  },
  en: {
    legalNotice: {
      title: 'Legal notice',
      body: [
        { h: 'Publisher' },
        `Engrami (engrami.app) is published by Nayan Chauveau, as a non-professional. Contact: ${CONTACT}.`,
        'In accordance with article 6, III, 2 of French law no. 2004-575 of 21 June 2004 on confidence in the digital economy, the publisher, a non-professional individual, has given his personal details to the host.',
        'Publication director: Nayan Chauveau.',
        { h: 'Host' },
        HOST_EN,
        { h: 'Content' },
        'The decks shown on Engrami are published by their authors, under the licence each one states on the deck’s page. Engrami’s code is open source.',
        `To report illegal content or ask for a deck to be removed, write to ${CONTACT} with the address of the page and the reason for your request.`,
      ],
    },
    terms: {
      title: 'Terms of use',
      body: [
        { h: 'Purpose' },
        'Engrami is a free service for sharing Anki decks and getting them up to date in Anki. These terms apply to any use of the engrami.app site and of the Engrami add-on. Using the service means accepting these terms.',
        { h: 'Access to the service' },
        'The catalogue can be browsed without an account. The service is provided free of charge, with no guarantee of availability: it may be interrupted, for example for maintenance, or changed at any time.',
        { h: 'Account' },
        'An account is created and opened with a sign-in link sent by email; there is no password. You are responsible for access to your inbox. You can delete your account at any time from the Account page.',
        'An Anki linked to your account (a “connected device”) installs and updates the decks you follow. You can disconnect a device at any time from the Connected devices page.',
        { h: 'Decks published by authors' },
        'Each author publishes their decks under their own responsibility. By publishing, they guarantee they hold the necessary rights to the content (text, images, sounds) and choose the licence under which they share it.',
        'The author allows Engrami, free of charge and for as long as the deck is published, to host, display and distribute their decks to the users of the service, as far as needed for it to work. They can ask for a deck to be removed at any time.',
        'Publishing content that is illegal, infringes the rights of others (copyright, privacy…), is hateful, or has nothing to do with learning is forbidden.',
        { h: 'Moderation' },
        'The first version of a new deck is reviewed before it appears in the catalogue. Engrami may hide or remove a deck, or delete an account, that does not follow these terms or whose content is reported as illegal. The reason for hiding a deck is shown to its author.',
        `Any content can be reported to ${CONTACT}.`,
        { h: 'Liability' },
        'Decks are provided as they are, by their authors: Engrami does not guarantee that their content is accurate. The add-on changes your Anki collection to install and update the decks you follow; it is up to you to keep backups of your collection, as Anki offers.',
        { h: 'Changes to these terms' },
        'These terms may change; the version in force is the one published on this page. They are governed by French law.',
        { h: 'Contact' },
        `For any question: ${CONTACT}.`,
      ],
    },
    privacy: {
      title: 'Privacy policy',
      body: [
        { h: 'Data controller' },
        `Nayan Chauveau, publisher of Engrami. Contact: ${CONTACT}.`,
        { h: 'Data processed' },
        'Account: your email address, to create the account and send you sign-in links, and the sessions open in your browser.',
        'Connected devices: the name of each Anki linked to your account and when it was last used. The token that lets it access the account is only kept in an irreversibly hashed form.',
        'Followed decks: the list of editions you follow, to install them in your Anki.',
        'Authors: your handle, which is public, and the decks you publish. Publish tokens are only kept in an irreversibly hashed form.',
        'Technical logs: the server records the requests it receives (IP address, page requested, date) for the security and proper working of the service.',
        'Engrami uses no audience measurement, no advertising and no tracking cookie. The only cookies are those needed to stay signed in.',
        { h: 'Purposes and legal bases' },
        'This data is used only to provide the service described in the terms of use (performance of the contract) and to keep it secure (legitimate interest). It is never sold or passed on.',
        { h: 'Retention' },
        'Account, connected device and follow data are kept as long as the account exists and erased when it is deleted. A disconnected device loses its access at once. Technical logs are kept for at most one year. Server backups are erased as they rotate.',
        { h: 'Recipients' },
        'Only the publisher can access the data. It is hosted by Hostinger International Ltd., in France; emails are sent through Hostinger’s mail service. No data is transferred outside the European Union.',
        { h: 'Your rights' },
        `You have the right to access, correct, erase, restrict, object to and port your data. You can delete your account yourself from the Account page, or write to ${CONTACT}; you will get an answer within one month.`,
        'You can also lodge a complaint with the CNIL, the French data protection authority (www.cnil.fr).',
      ],
    },
  },
}

/** `body` with `blocks` put right after the block `anchor` (a paragraph's start, or a heading). Throws when no block matches. */
function insertAfter(body: LegalBlock[], anchor: string, blocks: LegalBlock[]): LegalBlock[] {
  const at = body.findIndex((b) => (typeof b === 'string' ? b.startsWith(anchor) : b.h === anchor))
  if (at < 0) throw new Error(`Legal texts: anchor not found: ${anchor}`)
  return [...body.slice(0, at + 1), ...blocks, ...body.slice(at + 1)]
}

/** `body` with the block starting with `anchor` (a paragraph's start) replaced by `blocks`. Throws when no block matches. */
function replaceBlock(body: LegalBlock[], anchor: string, blocks: LegalBlock[]): LegalBlock[] {
  const at = body.findIndex((b) => typeof b === 'string' && b.startsWith(anchor))
  if (at < 0) throw new Error(`Legal texts: anchor not found: ${anchor}`)
  return [...body.slice(0, at), ...blocks, ...body.slice(at + 1)]
}

/** 2026-12-24: the 2026-11-30 texts plus the deck reviews (« Avis »). */
export const reviewsLegalTexts: LegalTexts = {
  fr: {
    ...previousLegalTexts.fr,
    terms: {
      ...previousLegalTexts.fr.terms,
      body: insertAfter(
        previousLegalTexts.fr.terms.body,
        'Il est interdit de publier un contenu illicite',
        [
          { h: 'Avis sur les decks' },
          'Un utilisateur connecté qui suit un deck peut lui donner une note de 1 à 5 et un court commentaire, publiés aussitôt et signés de son pseudo public. L’auteur du deck peut y répondre. Chacun reste responsable de ce qu’il écrit : un avis porte sur le deck, sans propos illicites, injurieux ou sans rapport, ni données personnelles d’autrui.',
          'Un avis peut être signalé avec le lien « Signaler » qui l’accompagne. Engrami peut masquer un avis, avec sa réponse, qui ne respecte pas ces conditions. Les erreurs dans les cartes se signalent plutôt sur le dépôt du deck, avec le lien « Signaler une erreur » de sa page.',
        ],
      ),
    },
    privacy: {
      ...previousLegalTexts.fr.privacy,
      body: insertAfter(
        insertAfter(previousLegalTexts.fr.privacy.body, 'Auteurs : votre pseudo', [
          'Avis : la note, le commentaire et la réponse de l’auteur du deck sont publics, avec le pseudo et la date. Un signalement (motif et précision éventuelle) n’est vu que par l’éditeur.',
        ]),
        'Les données du compte, des appareils connectés',
        [
          `Un avis et une réponse restent publiés après la suppression du compte, sous le pseudo marqué « compte supprimé » : vous pouvez les supprimer vous-même avant, ou en demander l’effacement à ${CONTACT}. Les signalements sont effacés avec le compte de leur auteur.`,
        ],
      ),
    },
  },
  en: {
    ...previousLegalTexts.en,
    terms: {
      ...previousLegalTexts.en.terms,
      body: insertAfter(previousLegalTexts.en.terms.body, 'Publishing content that is illegal', [
        { h: 'Reviews of decks' },
        'A signed-in user who follows a deck can give it a rating from 1 to 5 and a short comment, published at once and signed with their public handle. The deck’s author can answer. Everyone is responsible for what they write: a review is about the deck, with nothing illegal, abusive or off-topic, and no one else’s personal data.',
        'A review can be reported with the “Report” link next to it. Engrami may hide a review that does not follow these terms, along with its answer. Errors in the cards are best reported on the deck’s repository, with the “Report an error” link on its page.',
      ]),
    },
    privacy: {
      ...previousLegalTexts.en.privacy,
      body: insertAfter(
        insertAfter(previousLegalTexts.en.privacy.body, 'Authors: your handle', [
          'Reviews: the rating, the comment and the deck author’s answer are public, with the handle and the date. A report (reason and any details) is seen by the publisher only.',
        ]),
        'Account, connected device and follow data',
        [
          `A review and an answer stay published after the account is deleted, under the handle marked “account deleted”: you can delete them yourself beforehand, or ask for their erasure at ${CONTACT}. Reports are erased with their author’s account.`,
        ],
      ),
    },
  },
}

/** 2026-12-26: the reviews texts plus the decks that stay published after an account is deleted. */
export const keptDecksLegalTexts: LegalTexts = {
  fr: {
    ...reviewsLegalTexts.fr,
    terms: {
      ...reviewsLegalTexts.fr.terms,
      body: insertAfter(reviewsLegalTexts.fr.terms.body, 'L’auteur autorise Engrami', [
        `Un deck publié reste disponible après la suppression du compte de son auteur, pour les personnes qui le suivent, sous son pseudo marqué « compte supprimé ». Son retrait peut être demandé à ${CONTACT}.`,
      ]),
    },
    privacy: {
      ...reviewsLegalTexts.fr.privacy,
      body: insertAfter(
        reviewsLegalTexts.fr.privacy.body,
        'Un avis et une réponse restent publiés',
        [
          `Votre pseudo et les decks que vous avez publiés restent après la suppression du compte, le pseudo marqué « compte supprimé », et leurs jetons de publication sont révoqués. Vous pouvez demander le retrait d’un deck à ${CONTACT}.`,
        ],
      ),
    },
  },
  en: {
    ...reviewsLegalTexts.en,
    terms: {
      ...reviewsLegalTexts.en.terms,
      body: insertAfter(reviewsLegalTexts.en.terms.body, 'The author allows Engrami', [
        `A published deck stays available after its author’s account is deleted, for the people who follow it, under the handle marked “account deleted”. Its removal can be asked for at ${CONTACT}.`,
      ]),
    },
    privacy: {
      ...reviewsLegalTexts.en.privacy,
      body: insertAfter(
        reviewsLegalTexts.en.privacy.body,
        'A review and an answer stay published',
        [
          `Your handle and the decks you published stay after the account is deleted, the handle marked “account deleted”, and their publish tokens are revoked. You can ask for a deck to be removed at ${CONTACT}.`,
        ],
      ),
    },
  },
}

/** The kept decks texts plus the deck statistics, in the privacy policy only (the terms, unchanged, stay 2026-12-26). */
export const statsLegalTexts: LegalTexts = {
  fr: {
    ...keptDecksLegalTexts.fr,
    privacy: {
      ...keptDecksLegalTexts.fr.privacy,
      body: insertAfter(keptDecksLegalTexts.fr.privacy.body, 'Decks suivis :', [
        'Statistiques des decks : Engrami compte, par jour, les téléchargements et les vérifications de mise à jour de chaque deck par l’extension, et les suivis de chaque deck. Ces comptes ne contiennent rien qui permette d’identifier une personne : ni adresse IP, ni appareil, ni compte. Le nombre de personnes qui suivent un deck est public.',
      ]),
    },
  },
  en: {
    ...keptDecksLegalTexts.en,
    privacy: {
      ...keptDecksLegalTexts.en.privacy,
      body: insertAfter(keptDecksLegalTexts.en.privacy.body, 'Followed decks:', [
        'Deck statistics: Engrami counts, per day, the add-on’s downloads and update checks of each deck, and the follows of each deck. These counts hold nothing that identifies a person: no IP address, device or account. The number of people following a deck is public.',
      ]),
    },
  },
}

/** The statistics texts plus sign-in with Google, in the privacy policy only (the terms, unchanged, stay 2026-12-26). */
export const googleLegalTexts: LegalTexts = {
  fr: {
    ...statsLegalTexts.fr,
    privacy: {
      ...statsLegalTexts.fr.privacy,
      body: insertAfter(statsLegalTexts.fr.privacy.body, 'Compte :', [
        'Connexion avec Google, si vous la choisissez : Google transmet à Engrami l’adresse e-mail qu’il a vérifiée, votre nom et votre photo de profil. Seule l’adresse e-mail vérifiée par Google est conservée, pour relier la connexion à votre compte ; rien d’autre ne l’est. Google sait que vous vous êtes connecté à Engrami : sa propre politique de confidentialité s’applique à ce qu’il traite.',
      ]),
    },
  },
  en: {
    ...statsLegalTexts.en,
    privacy: {
      ...statsLegalTexts.en.privacy,
      body: insertAfter(statsLegalTexts.en.privacy.body, 'Account:', [
        'Sign-in with Google, if you choose it: Google sends Engrami the email address it verified, your name and your profile picture. Only the email address Google verified is kept, to link the sign-in to your account; nothing else is. Google knows you signed in to Engrami: its own privacy policy applies to what it processes.',
      ]),
    },
  },
}

/** The Google texts plus the tags: a paragraph in the terms and one in the privacy policy. */
export const tagsLegalTexts: LegalTexts = {
  fr: {
    ...googleLegalTexts.fr,
    terms: {
      ...googleLegalTexts.fr.terms,
      body: insertAfter(
        googleLegalTexts.fr.terms.body,
        'Il est interdit de publier un contenu illicite',
        [
          'Les tags d’un deck sont choisis par son auteur. Un utilisateur connecté qui suit un deck peut lui en proposer ; l’auteur les accepte ou les refuse, et peut bloquer un tag pour son deck. Une proposition s’affiche aussi d’elle-même lorsque trois personnes différentes l’ont faite, sauf si l’auteur a bloqué ce tag pour son deck ou si Engrami l’a banni ; tant que le deck affiche déjà 10 tags, elle attend qu’une place se libère. Un tag porte sur le sujet du deck, sans propos illicites, injurieux ou sans rapport ; Engrami peut retirer un tag d’un deck, fusionner deux tags ou bannir un tag qui ne respecte pas ces conditions.',
        ],
      ),
    },
    privacy: {
      ...googleLegalTexts.fr.privacy,
      body: insertAfter(googleLegalTexts.fr.privacy.body, 'Decks suivis :', [
        'Propositions de tags : le compte qui propose un tag pour un deck est conservé avec la proposition, que seul l’éditeur voit ; l’auteur du deck ne voit que le nombre de personnes qui l’ont proposé. La proposition est effacée dès qu’elle est réglée (le tag s’affiche, l’auteur la refuse ou la personne la retire), quand le tag est banni, ou avec le compte ou le deck.',
      ]),
    },
  },
  en: {
    ...googleLegalTexts.en,
    terms: {
      ...googleLegalTexts.en.terms,
      body: insertAfter(googleLegalTexts.en.terms.body, 'Publishing content that is illegal', [
        'A deck’s tags are chosen by its author. A signed-in user who follows a deck can propose tags for it; the author accepts or rejects them, and can block a tag for their deck. A proposal also shows up by itself once three different people have made it, unless the author blocked that tag for the deck or Engrami banned it; while the deck already shows 10 tags, it waits for a free place. A tag is about the deck’s subject, with nothing illegal, abusive or off-topic; Engrami may remove a tag from a deck, merge two tags or ban a tag that does not follow these terms.',
      ]),
    },
    privacy: {
      ...googleLegalTexts.en.privacy,
      body: insertAfter(googleLegalTexts.en.privacy.body, 'Followed decks:', [
        'Tag proposals: the account that proposes a tag for a deck is kept with the proposal, which only the publisher sees; the deck’s author sees only how many people proposed it. The proposal is erased once it is settled (the tag shows, the author rejects it or the person withdraws it), when the tag is banned, or with the account or the deck.',
      ]),
    },
  },
}

/**
 * The tags texts plus the audience measurement (self-hosted Umami, cookieless; contract in
 * infra-traefik's README, « Statistiques (Umami) »), in the privacy policy only: the terms,
 * unchanged, stay 2026-12-28. The excluded pages are site.config.json `analytics.privatePaths`.
 */
export const analyticsLegalTexts: LegalTexts = {
  fr: {
    ...tagsLegalTexts.fr,
    privacy: {
      ...tagsLegalTexts.fr.privacy,
      body: insertAfter(
        replaceBlock(
          replaceBlock(tagsLegalTexts.fr.privacy.body, 'Engrami n’utilise ni mesure d’audience', [
            'Mesure d’audience : pour savoir quelles pages sont consultées et d’où viennent les visites, Engrami utilise Umami, installé sur le serveur de l’éditeur, sans cookie. Il ne produit que des statistiques globales : page vue, site d’origine, campagne (paramètres utm du lien suivi), navigateur, système, type d’appareil, taille d’écran, langue, pays et région. L’adresse IP sert seulement à déduire le pays et n’est pas conservée ; un visiteur n’est représenté que par un identifiant technique qui change chaque mois. Les pages du compte et celle qui relie un appareil ne sont pas mesurées, et le réglage « Ne pas suivre » (Do Not Track) du navigateur est respecté.',
            'Engrami n’utilise ni publicité, ni cookie de suivi. Les seuls cookies sont ceux nécessaires à la connexion.',
          ]),
          'Ces données servent uniquement',
          [
            'Ces données servent uniquement à fournir le service décrit dans les conditions d’utilisation (exécution du contrat), à en assurer la sécurité et à mesurer sa fréquentation (intérêt légitime). Elles ne sont ni vendues ni cédées.',
          ],
        ),
        'Votre pseudo et les decks que vous avez publiés',
        ['Les statistiques de visite sont conservées 25 mois, puis supprimées automatiquement.'],
      ),
    },
  },
  en: {
    ...tagsLegalTexts.en,
    privacy: {
      ...tagsLegalTexts.en.privacy,
      body: insertAfter(
        replaceBlock(
          replaceBlock(tagsLegalTexts.en.privacy.body, 'Engrami uses no audience measurement', [
            'Audience measurement: to know which pages are read and where visits come from, Engrami uses Umami, installed on the publisher’s own server, without cookies. It only produces overall statistics: page viewed, referring site, campaign (utm parameters of the link followed), browser, operating system, device type, screen size, language, country and region. The IP address is only used to infer the country and is not stored; a visitor is only represented by a technical identifier that changes every month. Account pages and the page that connects a device are not measured, and the browser’s “Do Not Track” setting is respected.',
            'Engrami uses no advertising and no tracking cookie. The only cookies are those needed to stay signed in.',
          ]),
          'This data is used only',
          [
            'This data is used only to provide the service described in the terms of use (performance of the contract), and to keep it secure and measure its audience (legitimate interest). It is never sold or passed on.',
          ],
        ),
        'Your handle and the decks you published',
        ['Visit statistics are kept for 25 months, then deleted automatically.'],
      ),
    },
  },
}

/**
 * The analytics texts plus the deck reports (« Signaler ce deck ») and the notice-and-action
 * procedure of a host (LCEN art. 6, DSA art. 16): how to report, what happens, the repeat
 * infringer; the first-version review may ask for sources. In the privacy policy, what a report
 * keeps and for how long. The terms move to 2026-12-30. A draft for legal review.
 */
export const reportsLegalTexts: LegalTexts = {
  fr: {
    ...analyticsLegalTexts.fr,
    terms: {
      ...analyticsLegalTexts.fr.terms,
      body: insertAfter(
        replaceBlock(analyticsLegalTexts.fr.terms.body, 'Tout contenu peut être signalé', [
          { h: 'Signaler un contenu' },
          `N’importe qui peut signaler un deck, sans compte : avec le bouton « Signaler ce deck » de sa page, ou par e-mail à ${CONTACT} en indiquant l’adresse de la page. Pour une atteinte au droit d’auteur, indiquez l’œuvre concernée (titre, auteur, édition, pages ou figures reprises), si vous êtes le titulaire des droits ou son représentant, et une adresse pour vous répondre.`,
          `Chaque signalement est examiné rapidement. S’il est fondé, le deck est masqué : il quitte le catalogue et n’est plus distribué, y compris aux personnes qui le suivent. Son auteur voit la raison du masquage dans son espace auteur et peut la contester en écrivant à ${CONTACT} ; le deck peut être rétabli, une fois corrigé si besoin. Le compte d’un auteur qui publie de nouveau des contenus contrefaisants ou illicites peut être supprimé.`,
          'Signaler un contenu en le sachant licite, pour le faire retirer, est interdit et peut engager la responsabilité de son auteur.',
        ]),
        'La première version d’un nouveau deck est relue',
        [
          'Lors de cette relecture, Engrami peut demander à l’auteur la source des images et des sons de son deck. Un deck dont l’auteur ne peut pas montrer qu’il a le droit de les partager n’est pas publié.',
        ],
      ),
    },
    privacy: {
      ...analyticsLegalTexts.fr.privacy,
      body: insertAfter(
        insertAfter(analyticsLegalTexts.fr.privacy.body, 'Avis : la note', [
          'Signalements de decks : le motif, l’œuvre concernée, les précisions et, si vous la donnez, votre adresse e-mail. Seul l’éditeur les voit ; ni votre compte ni votre adresse IP ne sont enregistrés avec le signalement. L’éditeur est prévenu par e-mail de chaque signalement, sans votre adresse ni vos précisions. Ce traitement répond à l’obligation d’un hébergeur de recevoir et de traiter les signalements (obligation légale).',
        ]),
        'Les statistiques de visite sont conservées',
        [
          'L’adresse e-mail donnée avec un signalement de deck est effacée dès que le signalement est traité, et au plus tard 180 jours après son envoi. Le signalement lui-même est supprimé un an après avoir été traité.',
        ],
      ),
    },
  },
  en: {
    ...analyticsLegalTexts.en,
    terms: {
      ...analyticsLegalTexts.en.terms,
      body: insertAfter(
        replaceBlock(analyticsLegalTexts.en.terms.body, 'Any content can be reported', [
          { h: 'Reporting content' },
          `Anyone can report a deck, without an account: with the “Report this deck” button on its page, or by email to ${CONTACT} with the address of the page. For a copyright infringement, say which work is concerned (title, author, edition, pages or figures copied), whether you hold the rights or represent their holder, and an address to answer you.`,
          `Every report is reviewed promptly. If it is well-founded, the deck is hidden: it leaves the catalogue and is no longer distributed, including to the people who follow it. Its author sees the reason in their author space and can contest it by writing to ${CONTACT}; the deck can be restored, once corrected if needed. The account of an author who again publishes infringing or illegal content may be deleted.`,
          'Reporting content you know to be lawful, to have it removed, is forbidden and may make you liable.',
        ]),
        'The first version of a new deck is reviewed',
        [
          'During this review, Engrami may ask the author for the source of the images and sounds in their deck. A deck whose author cannot show they have the right to share them is not published.',
        ],
      ),
    },
    privacy: {
      ...analyticsLegalTexts.en.privacy,
      body: insertAfter(
        insertAfter(analyticsLegalTexts.en.privacy.body, 'Reviews: the rating', [
          'Deck reports: the reason, the work concerned, the details and, if you give it, your email address. Only the publisher sees them; neither your account nor your IP address is recorded with the report. The publisher is told of each report by email, without your address or details. This processing meets a host’s duty to receive and act on reports (legal obligation).',
        ]),
        'Visit statistics are kept',
        [
          'The email address given with a deck report is erased as soon as the report is settled, and at the latest 180 days after it was sent. The report itself is deleted one year after it was settled.',
        ],
      ),
    },
  },
}

/**
 * The reports texts plus the error tracking (Sentry, site.config.json `errorTracking`; the kit's
 * filter, packages/errors, keeps no IP address, email, cookie or query string and masks the
 * private pages), in the privacy policy only: the terms, unchanged, stay 2026-12-30. Sentry's
 * organisation is in the EU region (Frankfurt), its retention 90 days at most.
 */
export const errorTrackingLegalTexts: LegalTexts = {
  fr: {
    ...reportsLegalTexts.fr,
    privacy: {
      ...reportsLegalTexts.fr.privacy,
      body: insertAfter(
        replaceBlock(
          replaceBlock(
            insertAfter(reportsLegalTexts.fr.privacy.body, 'Journaux techniques :', [
              'Erreurs techniques : quand une page ou le serveur rencontre une erreur, Engrami l’envoie à Sentry pour pouvoir la corriger : le message d’erreur, la page concernée (sans ses paramètres), le navigateur, le système et le type d’appareil. Les données personnelles sont filtrées avant l’envoi : ni votre adresse IP, ni votre adresse e-mail, ni vos cookies ne sont transmis, et l’adresse des pages du compte et de celle qui relie un appareil est masquée.',
            ]),
            'Ces données servent uniquement',
            [
              'Ces données servent uniquement à fournir le service décrit dans les conditions d’utilisation (exécution du contrat), à en assurer la sécurité, à corriger ses erreurs et à mesurer sa fréquentation (intérêt légitime). Elles ne sont ni vendues ni cédées.',
            ],
          ),
          'Les données ne sont accessibles',
          [
            'Les données ne sont accessibles qu’à l’éditeur. Elles sont hébergées par Hostinger International Ltd., en France ; les e-mails sont envoyés par la messagerie Hostinger. Les erreurs techniques sont transmises à Sentry (Functional Software, Inc.), qui les héberge dans l’Union européenne, à Francfort (Allemagne).',
            'Functional Software, Inc. étant une société des États-Unis, ces erreurs peuvent y être traitées. Ce transfert éventuel repose sur le cadre de protection des données entre l’Union européenne et les États-Unis ou sur les clauses contractuelles types de la Commission européenne. Aucune autre donnée n’est transférée hors de l’Union européenne.',
          ],
        ),
        'L’adresse e-mail donnée avec un signalement',
        [
          'Les erreurs techniques sont conservées 90 jours au plus chez Sentry, puis supprimées automatiquement.',
        ],
      ),
    },
  },
  en: {
    ...reportsLegalTexts.en,
    privacy: {
      ...reportsLegalTexts.en.privacy,
      body: insertAfter(
        replaceBlock(
          replaceBlock(
            insertAfter(reportsLegalTexts.en.privacy.body, 'Technical logs:', [
              'Technical errors: when a page or the server runs into an error, Engrami sends it to Sentry so that it can be fixed: the error message, the page concerned (without its parameters), the browser, the operating system and the device type. Personal data is filtered out before sending: neither your IP address, nor your email address, nor your cookies are sent, and the address of the account pages and of the page that connects a device is masked.',
            ]),
            'This data is used only',
            [
              'This data is used only to provide the service described in the terms of use (performance of the contract), and to keep it secure, fix its errors and measure its audience (legitimate interest). It is never sold or passed on.',
            ],
          ),
          'Only the publisher can access the data',
          [
            'Only the publisher can access the data. It is hosted by Hostinger International Ltd., in France; emails are sent through Hostinger’s mail service. Technical errors are sent to Sentry (Functional Software, Inc.), which hosts them in the European Union, in Frankfurt (Germany).',
            'As Functional Software, Inc. is a United States company, these errors may be processed there. This possible transfer relies on the EU–US Data Privacy Framework or on the European Commission’s standard contractual clauses. No other data is transferred outside the European Union.',
          ],
        ),
        'The email address given with a deck report',
        ['Technical errors are kept for at most 90 days at Sentry, then deleted automatically.'],
      ),
    },
  },
}

/**
 * The error tracking texts plus the card suggestions (« Suggérer une correction »): what is kept for a
 * suggestion, what is published (a public GitHub issue, and nothing of the learner but the name
 * they type), the abuse report and the blocks, and the retention. The terms keep their version
 * 2026-12-30. A draft for legal review.
 */
export const suggestionsLegalTexts: LegalTexts = {
  fr: {
    ...errorTrackingLegalTexts.fr,
    privacy: {
      ...errorTrackingLegalTexts.fr.privacy,
      body: insertAfter(
        insertAfter(errorTrackingLegalTexts.fr.privacy.body, 'Signalements de decks', [
          'Suggestions de corrections : quand vous proposez une correction à un deck dont l’auteur a lié son dépôt GitHub, Engrami ouvre une issue publique sur ce dépôt, au nom de l’application GitHub d’Engrami. Elle contient le deck, l’édition, la version et la note concernés, le type de note et le champ, la valeur enregistrée du champ (en HTML), le texte actuel et le texte que vous proposez, ou la correction que vous décrivez, la raison si vous en donnez une, et le nom que vous avez saisi, s’il y en a un. Rien d’autre de vous n’est publié : ni votre compte, ni votre adresse e-mail, ni votre pseudo. Une issue publique est lisible par tout le monde, et son auteur ou GitHub peuvent la conserver : ne mettez dans une suggestion rien que vous ne voulez pas rendre public. Engrami ne garde pas le texte que vous proposez une fois l’issue ouverte.',
          'Pour limiter les abus, Engrami conserve, pour chaque suggestion : le deck, l’édition, la version, l’identifiant de la note, le champ concerné, le lien avec votre compte, la date, le numéro et l’adresse de l’issue, et l’empreinte d’un jeton qui sert au signalement d’abus. Quiconque lit l’issue peut signaler une suggestion abusive depuis son pied de page, sans compte, avec une note facultative que seul l’éditeur voit ; l’éditeur peut alors écarter le signalement ou empêcher votre compte de suggérer des corrections, en gardant le motif et la date de ce blocage jusqu’à la suppression de votre compte. Ce traitement repose sur l’intérêt légitime de protéger le service et les auteurs contre les abus.',
          'Côté auteur : quand vous liez un deck à un dépôt GitHub, Engrami conserve l’identifiant de l’installation de l’application GitHub, l’identifiant du dépôt, son propriétaire et son nom (un identifiant GitHub), l’identifiant numérique GitHub du propriétaire, la branche par défaut du dépôt et le fait qu’il soit privé ou non, le compte qui a fait la liaison et la date. La liaison passe par une autorisation GitHub (OAuth) : le jeton de votre compte GitHub n’est jamais conservé, et seule la liste des dépôts proposés attend, au plus quelques minutes, dans une ligne temporaire effacée au plus tard un jour après son expiration. GitHub reçoit les issues que le site crée sur votre dépôt. La liaison est supprimée par « Ne plus recevoir les corrections », avec le deck, ou avec votre compte.',
        ]),
        'L’adresse e-mail donnée avec un signalement de deck',
        [
          'Pour une suggestion de correction, le lien avec votre compte est effacé 90 jours après son envoi, ou dès la suppression de votre compte. La ligne elle-même (sans le texte proposé) est supprimée un an après l’envoi. Un signalement d’abus et sa note font partie de la ligne de la suggestion : ils sont supprimés avec elle, un an après l’envoi de la suggestion, traités ou non. Le blocage d’un compte (motif et date) est supprimé avec le compte. L’issue publique reste sur GitHub, hors du contrôle d’Engrami.',
        ],
      ),
    },
  },
  en: {
    ...errorTrackingLegalTexts.en,
    privacy: {
      ...errorTrackingLegalTexts.en.privacy,
      body: insertAfter(
        insertAfter(errorTrackingLegalTexts.en.privacy.body, 'Deck reports', [
          'Suggested fixes: when you suggest a fix to a deck whose author has linked their GitHub repository, Engrami opens a public issue on that repository, as Engrami’s GitHub App. It holds the deck, edition, version and note concerned, the note type and field, the stored value of the field (as HTML), the current text and the text you propose, or the fix you describe, the reason if you give one, and the name you typed, if any. Nothing else about you is published: not your account, not your email address, not your handle. A public issue can be read by anyone, and its owner or GitHub may keep it: put nothing in a suggestion that you do not want to make public. Engrami does not keep the text you propose once the issue is opened.',
          'To limit abuse, Engrami keeps, for each suggestion: the deck, edition, version, note identifier, field concerned, the link to your account, the date, the issue’s number and address, and the fingerprint of a token used for the abuse report. Anyone who reads the issue can report an abusive suggestion from its footer, without an account, with an optional note that only the publisher sees; the publisher can then dismiss the report or stop your account from suggesting fixes, keeping the reason and date of that block until your account is deleted. This processing rests on the legitimate interest of protecting the service and authors against abuse.',
          'Author side: when you link a deck to a GitHub repository, Engrami keeps the GitHub App installation identifier, the repository identifier, its owner and name (a GitHub login), the owner’s numeric GitHub identifier, the repository’s default branch and whether it is private, the account that made the link and the date. The link goes through a GitHub authorisation (OAuth): the token of your GitHub account is never kept, and only the list of repositories offered waits, for a few minutes at most, in a temporary row erased at the latest a day after it expires. GitHub receives the issues the site creates on your repository. The link is deleted by “Stop receiving corrections”, with the deck, or with your account.',
        ]),
        'The email address given with a deck report',
        [
          'For a suggested fix, the link to your account is erased 90 days after it was sent, or as soon as you delete your account. The row itself (without the proposed text) is deleted one year after it was sent. An abuse report and its note are part of the suggestion’s row: they are deleted with it, one year after the suggestion was sent, settled or not. An account block (reason and date) is deleted with the account. The public issue stays on GitHub, outside Engrami’s control.',
        ],
      ),
    },
  },
}

/** Every version a page may still hold, oldest first (see `replacePlaceholderLegalPages`). */
export const earlierLegalTexts: readonly LegalTexts[] = [
  previousLegalTexts,
  reviewsLegalTexts,
  keptDecksLegalTexts,
  statsLegalTexts,
  googleLegalTexts,
  tagsLegalTexts,
  analyticsLegalTexts,
  reportsLegalTexts,
  errorTrackingLegalTexts,
]

/** The texts the site carries: always the newest. */
export const engramiLegalTexts: LegalTexts = suggestionsLegalTexts

const node = { direction: 'ltr' as const, format: '' as const, indent: 0, version: 1 }
const text = (value: string) => ({
  type: 'text',
  text: value,
  detail: 0,
  format: 0,
  mode: 'normal',
  style: '',
  version: 1,
})

/** Lexical rich text: paragraphs and `h2` section headings. */
export function legalRichText(blocks: readonly LegalBlock[]) {
  return {
    root: {
      ...node,
      type: 'root',
      children: blocks.map((block) =>
        typeof block === 'string'
          ? { ...node, type: 'paragraph', textFormat: 0, children: [text(block)] }
          : { ...node, type: 'heading', tag: 'h2', children: [text(block.h)] },
      ),
    },
  }
}

/** The text of a Lexical body, one line per top-level block. */
export function plainText(body: unknown): string {
  const words = (value: unknown): string => {
    if (!value || typeof value !== 'object') return ''
    const own: unknown = Reflect.get(value, 'text')
    const children: unknown = Reflect.get(value, 'children')
    return (
      (typeof own === 'string' ? own : '') +
      (Array.isArray(children) ? children.map(words).join('') : '')
    )
  }
  const root: unknown = body && typeof body === 'object' ? Reflect.get(body, 'root') : null
  const blocks: unknown = root && typeof root === 'object' ? Reflect.get(root, 'children') : null
  return Array.isArray(blocks) ? blocks.map(words).join('\n') : ''
}

/**
 * Puts Engrami's texts in the legal pages that are empty or still hold the starter's placeholder
 * (same text, read as plain text) or any earlier version of the texts (same rule); a page edited in the
 * administration is never touched. Returns the pages replaced, as `locale:key`.
 */
export async function replacePlaceholderLegalPages(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): Promise<string[]> {
  const replaced: string[] = []
  for (const locale of ['fr', 'en'] as const) {
    const current = await payload.findGlobal({
      slug: 'legal-pages',
      locale,
      fallbackLocale: false,
      depth: 0,
      ...(req ? { req } : {}),
    })
    const data: Record<string, unknown> = {}
    for (const key of ['legalNotice', 'terms', 'privacy'] as const) {
      const placeholder = legalPlaceholders[locale][key].body.join('\n')
      const written = plainText(current[key].body).trim()
      // Never written (empty), still the starter's placeholder, or still exactly an earlier
      // version of the texts: the site's texts go in. Anything else was edited by hand and stays.
      const matched = earlierLegalTexts.find(
        (version) => written === plainText(legalRichText(version[locale][key].body)).trim(),
      )
      const isEarlier = matched !== undefined
      if (written && written !== placeholder && !isEarlier) continue
      const texts = engramiLegalTexts[locale][key]
      // A page the newer texts did not change (the legal notice) has nothing to upgrade.
      if (
        matched &&
        plainText(legalRichText(matched[locale][key].body)) === plainText(legalRichText(texts.body))
      )
        continue
      // An upgraded page keeps a title the administrator changed; only the matched one moves on.
      const keepsTitle =
        matched && current[key].title && current[key].title !== matched[locale][key].title
      const page: Record<string, unknown> = {
        ...current[key],
        title: keepsTitle ? current[key].title : texts.title,
        body: legalRichText(texts.body),
      }
      // The terms' version: these texts' own, unless the placeholder already had a real one (a
      // page never written only has the default « brouillon »). Upgraded earlier texts always move on.
      if (key === 'terms' && (!written || !page['version'] || isEarlier))
        page['version'] = LEGAL_TEXTS_VERSION
      data[key] = page
      replaced.push(`${locale}:${key}`)
    }
    if (Object.keys(data).length)
      await payload.updateGlobal({
        slug: 'legal-pages',
        locale,
        data,
        ...(req ? { req } : {}),
      })
  }
  return replaced
}
