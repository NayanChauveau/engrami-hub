import type { DeckStatus } from './domain/status'
import { MAX_DECKS_PER_AUTHOR } from './domain/quotas'
import type { Failure } from './ui/results'

const fr = {
  follows: {
    listTitle: 'Decks suivis',
    nav: 'Decks suivis',
    intro:
      'Les decks que vous suivez s’installent et se mettent à jour tout seuls dans Anki connecté à votre compte.',
    empty:
      'Vous ne suivez encore aucun deck. Sur la page d’un deck, choisissez « Suivre dans Anki ».',
    browse: 'Parcourir le catalogue',
    edition: (code: string) => `Édition ${code}`,
    by: 'par',
    withdrawn: 'Retiré',
    withdrawnHint: 'Ce deck a été retiré d’Engrami. Vos cartes restent dans Anki.',
    followedAt: 'Suivi depuis le',
    unfollow: 'Ne plus suivre',
    unfollowLabel: (name: string, edition: string) => `Ne plus suivre ${name} (${edition})`,
  },
  devices: {
    title: 'Autoriser cet Anki ?',
    codeLabel: 'Code affiché dans Anki',
    codeHint: '8 lettres et chiffres, par exemple ABCD-2345.',
    codeInvalid:
      'Ce code n’a pas le bon format : recopiez les 8 lettres et chiffres affichés dans Anki.',
    continue: 'Continuer',
    signInLead: 'Connectez-vous pour autoriser cet Anki',
    signIn: 'Se connecter',
    compare: 'Vérifiez que c’est le même code que dans Anki.',
    approve: 'Autoriser',
    deny: 'Refuser',
    invalid: 'Ce code n’est plus valable. Relancez la connexion depuis Anki.',
    approved: 'C’est bon ! Vous pouvez retourner dans Anki.',
    denied: 'Demande refusée.',
    listTitle: 'Appareils connectés',
    nav: 'Appareils connectés',
    empty: 'Aucun Anki connecté. Dans Anki : Outils › Engrami › Se connecter.',
    connectedAt: 'Connecté le',
    lastUsed: 'Dernière utilisation',
    never: 'Pas encore utilisé',
    justNow: 'À l’instant',
    disconnect: 'Déconnecter',
  },
  common: {
    busy: 'Un instant…',
    error: 'Impossible de traiter la demande. Réessayez dans quelques instants.',
    signedOut: 'Votre session a expiré. Reconnectez-vous pour continuer.',
    maintenance: 'Le site est en maintenance : réessayez un peu plus tard.',
    cancel: 'Annuler',
  },
  space: {
    title: 'Espace auteur',
    intro:
      'Publiez vos decks Engrami depuis leur dépôt : chaque deck a son jeton, que la CI utilise pour envoyer ses éditions à Engrami.',
    handleTitle: 'Choisissez votre pseudo',
    handleIntro:
      'Votre pseudo est public : il fait partie de l’adresse de tous vos decks, et ne peut plus être changé ensuite.',
    handleLabel: 'Pseudo',
    handleHint: 'De 3 à 30 caractères : lettres minuscules, chiffres et tirets.',
    handleSubmit: 'Choisir ce pseudo',
    handleErrors: {
      invalid_handle:
        'Ce pseudo n’est pas valable : de 3 à 30 caractères, lettres minuscules, chiffres et tirets simples.',
      reserved_handle: 'Ce pseudo est réservé. Choisissez-en un autre.',
      handle_taken: 'Ce pseudo est déjà pris. Choisissez-en un autre.',
      handle_already_chosen: 'Vous avez déjà choisi un pseudo : rechargez la page.',
    },
    handleIs: 'Votre pseudo :',
    decksTitle: 'Vos decks',
    noDecks: 'Vous n’avez pas encore de deck.',
    newTitle: 'Nouveau deck',
    newIntro:
      'Donnez l’identifiant de votre deck : la valeur de deck.id dans son deck.json. Vous relierez ensuite son dépôt GitHub depuis sa page.',
    deckIdLabel: 'Identifiant du deck (deck.id)',
    deckIdHint: 'Lettres minuscules, chiffres et tirets, comme dans deck.json.',
    newSubmit: 'Créer le deck',
    createErrors: {
      invalid_deck_id:
        'Cet identifiant n’est pas valable : lettres minuscules, chiffres et tirets, comme dans deck.json.',
      deck_exists: 'Vous avez déjà un deck avec cet identifiant.',
      deck_limit: `Vous avez atteint la limite de ${MAX_DECKS_PER_AUTHOR} decks par auteur.`,
      no_handle: 'Choisissez d’abord votre pseudo.',
    },
    createdTitle: 'Deck créé',
    created: (deckId: string) =>
      `Le deck ${deckId} est créé. Il reste en attente de validation jusqu’à sa relecture par un administrateur.`,
    openDeck: 'Voir le deck',
    newDeck: '+ Nouveau deck',
    noVersion: 'Aucune version reçue',
    lastVersion: (version: string) => `version ${version}`,
    nav: 'Espace auteur',
    unverified: 'Source non vérifiée',
  },
  status: {
    pending: 'En attente de validation',
    approved: 'Publié',
    hidden: 'Masqué',
  } satisfies Record<DeckStatus, string>,
  /** A `pending` deck that has received nothing yet. */
  awaitingFirstVersion: 'En attente de la première version',
  deck: {
    breadcrumb: 'Fil d’Ariane',
    guideTitle: 'Mettre en ligne ce deck',
    guideIntro: 'Trois étapes, depuis le dépôt GitHub du deck :',
    guideSteps: {
      repository: {
        title: 'Le dépôt',
        before: 'Reliez le deck à son dépôt GitHub et donnez au job de publication la permission',
        after:
          ' : il publie alors sans secret. Hors de GitHub, créez plutôt un jeton (secret ENGRAMI_TOKEN).',
        link: 'Relier le dépôt',
        tokenLink: 'Créer un jeton',
      },
      address: {
        title: 'L’adresse du site',
        before:
          'Dans le dépôt, ouvrez Settings → Secrets and variables → Actions, onglet Variables, et ajoutez la variable',
        after: 'avec cette valeur :',
        label: 'Valeur de ENGRAMI_HUB_URL',
      },
      push: {
        title: 'Le push',
        text: 'Poussez sur main : le workflow envoie chaque édition à Engrami. La première version attend la validation d’un administrateur.',
      },
    },
    guideLink: 'Lire le guide complet',
    viewPage: 'Voir la page du deck',
    tagsTitle: 'Tags',
    tagsIntro:
      'Vos tags (de 1 à 5) rangent le deck dans le catalogue. Ceux que propose la communauté s’y ajoutent, 10 au plus en tout : gérez-les depuis la page publique du deck.',
    tagsMissing:
      'Ce deck n’a pas encore de tag : ajoutez-en de 1 à 5, sans quoi il ne peut pas être validé.',
    tagsSave: 'Enregistrer les tags',
    tagsSaved: 'Tags enregistrés.',
    stats: {
      title: 'Statistiques',
      last30: '30 derniers jours',
      allTime: 'Depuis le début',
      followers: 'Suivis',
      followersHelp: 'Comptes qui suivent au moins une édition, aujourd’hui.',
      reviews: 'Avis',
      installs: 'Installations',
      updates: 'Mises à jour',
      active: 'Installations actives (estimation)',
      activeHelp: 'Moyenne des vérifications quotidiennes de l’extension sur les 7 derniers jours.',
      unknown: 'Version inconnue de l’extension',
      unknownHelp:
        'Téléchargements par une ancienne version de l’extension, qui ne dit pas s’il s’agit d’une installation ou d’une mise à jour.',
      chartTitle: '12 dernières semaines',
      chartFollows: 'Suivis des éditions',
      chartCaption:
        'Par semaine : suivis des éditions en fin de semaine, installations, installations actives par jour (estimation).',
      week: 'Semaine du',
      showFigures: 'Voir les chiffres',
      byEdition: 'Par édition',
      edition: 'Édition',
      none: '—',
    },
    statusHelp: {
      pending:
        'Un administrateur doit valider ce deck avant qu’il apparaisse dans le catalogue. En attendant, sa page n’est visible que par vous et les administrateurs : vous pouvez y voir l’aperçu des cartes et le suivre dans Anki.',
      approved: 'Ce deck est publié : il apparaît dans le catalogue.',
      hidden: 'Ce deck est masqué : il n’apparaît plus dans le catalogue et n’est plus servi.',
    } satisfies Record<DeckStatus, string>,
    awaitingFirstVersionHelp:
      'Publiez une première version depuis votre dépôt : elle sera ensuite relue avant d’apparaître dans le catalogue.',
    hiddenReason: 'Raison :',
    editionsTitle: 'Éditions et versions',
    noEditions:
      'Aucune version reçue pour l’instant. Elles apparaîtront ici après la première publication par la CI.',
    testAddress: 'Adresse de test, à coller dans l’extension :',
    testAddressPattern:
      'Chaque édition aura son adresse, à coller dans l’extension pour tester le deck :',
    copyAddress: 'Copier l’adresse',
    versionsCaption: (edition: string) => `Versions reçues de l’édition ${edition}`,
    receivedAt: 'Reçue le',
    version: 'Version',
    notes: 'Notes',
    ciTitle: 'Publier depuis la CI',
    ciIntro:
      'Dans le dépôt GitHub du deck, ouvrez Settings → Secrets and variables → Actions, puis ajoutez :',
    ciSecret: 'Secret',
    ciSecretValue: 'le jeton de ce deck, seulement pour publier sans dépôt relié',
    ciVariable: 'Variable',
    ciOutro:
      'Poussez ensuite sur main : l’étape de publication du workflow envoie chaque édition à Engrami.',
    badgeTitle: 'Badge du README',
    badgeIntro:
      'Collez cet extrait en haut du README de votre dépôt : le badge mène à la page du deck et affiche ses abonnés une fois le deck validé.',
    badgeLabel: 'Extrait Markdown',
    badgeCopy: 'Copier l’extrait',
    badgePreview: 'Aperçu du badge',
    lastUsed: (date: string) => `Dernière utilisation du jeton : ${date}.`,
    neverUsed: 'Le jeton n’a pas encore servi.',
  },
  github: {
    title: 'Dépôt GitHub',
    intro:
      'Reliez ce deck à son dépôt GitHub pour publier sans jeton et afficher une source vérifiée',
    help: 'Installez l’App Engrami sur le dépôt du deck. Il faut en être administrateur.',
    start: 'Relier le dépôt GitHub',
    alreadyInstalled: 'J’ai déjà installé l’App',
    linkedTo: 'Relié à',
    repositoryOf: (repository: string) => `Le dépôt ${repository} sur GitHub`,
    publishing: 'Publier depuis GitHub',
    branch: 'Branche',
    workflow: 'Fichier du workflow',
    save: 'Enregistrer',
    saved: 'Réglages enregistrés.',
    noVerifiedBefore: 'Aucune publication vérifiée pour l’instant : ajoutez',
    noVerifiedAfter: 'au job de publication.',
    snippetLabel: 'Le job de publication du modèle',
    lastVerified: (date: string) => `Dernière publication vérifiée : ${date}`,
    suggestions: 'Recevoir les suggestions des apprenants',
    suggestionsHelp:
      'Engrami ouvre une issue dans ce dépôt pour chaque correction proposée depuis la page du deck.',
    unlink: 'Délier',
    unlinkQuestion:
      'Délier le dépôt ? La publication depuis GitHub s’arrête aussitôt, et les apprenants ne peuvent plus envoyer de suggestions.',
    unlinkConfirm: 'Oui, délier',
    cancel: 'Annuler',
    relink: 'Relier à nouveau',
    unlinked: 'Le dépôt est délié.',
    settingsErrors: {
      invalid_branch:
        'Ce nom de branche n’est pas valable : de 1 à 255 caractères, sans espace, et sans « refs/ » devant.',
      invalid_workflow:
        'Ce nom de fichier n’est pas valable : un nom en .yml ou .yaml (lettres, chiffres, point, tiret, tiret bas) de 100 caractères au plus, comme deck.yml.',
    },
    broken: {
      uninstalled:
        'L’App Engrami n’est plus installée sur ce dépôt (ou n’y a plus accès) : les suggestions ne peuvent plus arriver.',
      issues_disabled:
        'Les issues sont désactivées sur ce dépôt : activez-les, ou reliez le deck à un autre dépôt.',
    },
    notices: {
      linked: 'Le deck est relié à ce dépôt.',
      pick: 'Plusieurs dépôts conviennent : choisissez celui du deck.',
      'error-state': 'Ce lien a expiré ou a déjà servi. Recommencez depuis cette page.',
      'error-denied': 'GitHub n’a pas confirmé que vous aviez accès à cette installation.',
      'error-no_admin_repository':
        'Aucun dépôt de cette installation ne vous donne le droit d’administrateur. Seul un administrateur d’un dépôt peut y relier un deck.',
      'error-unavailable': 'GitHub ne répond pas pour le moment. Réessayez dans quelques instants.',
    },
    pickTitle: 'Choisissez le dépôt du deck',
    pickIntro: 'Les dépôts de l’installation dont vous êtes administrateur :',
    pick: (repository: string) => `Choisir ${repository}`,
    pickErrors: {
      state:
        'Ce choix a expiré ou a déjà servi. Recommencez depuis le bouton « Relier le dépôt GitHub ».',
      repository:
        'Ce dépôt ne fait pas partie de la liste. Recommencez depuis le bouton « Relier le dépôt GitHub ».',
    },
  },
  token: {
    title: 'Jeton de publication',
    sectionTitle: 'Publier hors de GitHub',
    intro:
      'Hors de GitHub Actions (la CLI sur votre machine, une autre CI), Engrami reconnaît le deck à son jeton. Il n’est affiché qu’une fois : s’il est perdu, régénérez-en un.',
    none: 'Ce deck n’a pas de jeton.',
    create: 'Créer un jeton',
    revokedState: 'Le jeton de ce deck est révoqué.',
    verifiedHint:
      'Ce deck publie depuis GitHub sans jeton : vous pouvez révoquer celui-ci et supprimer le secret ENGRAMI_TOKEN.',
    newTitle: 'Votre nouveau jeton',
    warning:
      'Copiez ce jeton maintenant : il ne sera plus affiché. Perdu ? Régénérez-le depuis la page du deck.',
    where: 'Collez-le dans le secret ENGRAMI_TOKEN du dépôt du deck.',
    close: 'Fermer',
    label: 'Jeton de publication',
    copy: 'Copier',
    copied: 'Copié.',
    copyFailed: 'Copie impossible : sélectionnez le texte et copiez-le.',
    hide: 'J’ai copié le jeton',
    regenerate: 'Régénérer le jeton',
    regenerateQuestion:
      'Régénérer le jeton ? L’ancien cesse aussitôt de fonctionner : il faudra mettre à jour le secret ENGRAMI_TOKEN du dépôt.',
    regenerateConfirm: 'Oui, régénérer',
    revoke: 'Révoquer le jeton',
    revokeQuestion:
      'Révoquer le jeton ? Il ne pourra plus publier ce deck ; la publication depuis un dépôt GitHub relié continue.',
    revokeConfirm: 'Oui, révoquer',
    cancel: 'Annuler',
    revoked: 'Le jeton est révoqué. Créez-en un pour publier à nouveau hors de GitHub.',
  },
}

type DeckMessages = typeof fr

const en: DeckMessages = {
  follows: {
    listTitle: 'Followed decks',
    nav: 'Followed decks',
    intro: 'The decks you follow install and update themselves in Anki connected to your account.',
    empty: 'You do not follow any deck yet. On a deck’s page, choose “Follow in Anki”.',
    browse: 'Browse the catalogue',
    edition: (code: string) => `Edition ${code}`,
    by: 'by',
    withdrawn: 'Withdrawn',
    withdrawnHint: 'This deck was withdrawn from Engrami. Your cards stay in Anki.',
    followedAt: 'Followed since',
    unfollow: 'Unfollow',
    unfollowLabel: (name: string, edition: string) => `Unfollow ${name} (${edition})`,
  },
  devices: {
    title: 'Authorize this Anki?',
    codeLabel: 'Code shown in Anki',
    codeHint: '8 letters and digits, for example ABCD-2345.',
    codeInvalid:
      'This code is not in the right format: copy the 8 letters and digits shown in Anki.',
    continue: 'Continue',
    signInLead: 'Sign in to authorize this Anki',
    signIn: 'Sign in',
    compare: 'Check that this is the same code as in Anki.',
    approve: 'Authorize',
    deny: 'Deny',
    invalid: 'This code is no longer valid. Start connecting again from Anki.',
    approved: 'All done! You can return to Anki.',
    denied: 'Request denied.',
    listTitle: 'Connected devices',
    nav: 'Connected devices',
    empty: 'No Anki connected. In Anki: Tools › Engrami › Connect.',
    connectedAt: 'Connected on',
    lastUsed: 'Last used',
    never: 'Not used yet',
    justNow: 'Just now',
    disconnect: 'Disconnect',
  },
  common: {
    busy: 'One moment…',
    error: 'The request cannot be processed. Please try again in a few moments.',
    signedOut: 'Your session has expired. Sign in again to continue.',
    maintenance: 'The website is under maintenance: please try again later.',
    cancel: 'Cancel',
  },
  space: {
    title: 'Author space',
    intro:
      'Publish your Engrami decks from their repository: each deck has its token, which the CI uses to send its editions to Engrami.',
    handleTitle: 'Choose your handle',
    handleIntro:
      'Your handle is public: it is part of the address of all your decks, and cannot be changed afterwards.',
    handleLabel: 'Handle',
    handleHint: '3 to 30 characters: lowercase letters, digits and hyphens.',
    handleSubmit: 'Choose this handle',
    handleErrors: {
      invalid_handle:
        'This handle is not valid: 3 to 30 characters, lowercase letters, digits and single hyphens.',
      reserved_handle: 'This handle is reserved. Choose another one.',
      handle_taken: 'This handle is already taken. Choose another one.',
      handle_already_chosen: 'You have already chosen a handle: reload the page.',
    },
    handleIs: 'Your handle:',
    decksTitle: 'Your decks',
    noDecks: 'You have no deck yet.',
    newTitle: 'New deck',
    newIntro:
      'Give your deck’s identifier: the value of deck.id in its deck.json. You then link its GitHub repository from its page.',
    deckIdLabel: 'Deck identifier (deck.id)',
    deckIdHint: 'Lowercase letters, digits and hyphens, as in deck.json.',
    newSubmit: 'Create the deck',
    createErrors: {
      invalid_deck_id:
        'This identifier is not valid: lowercase letters, digits and hyphens, as in deck.json.',
      deck_exists: 'You already have a deck with this identifier.',
      deck_limit: `You have reached the limit of ${MAX_DECKS_PER_AUTHOR} decks per author.`,
      no_handle: 'Choose your handle first.',
    },
    createdTitle: 'Deck created',
    created: (deckId: string) =>
      `The deck ${deckId} is created. It awaits approval until an administrator reviews it.`,
    openDeck: 'Open the deck',
    newDeck: '+ New deck',
    noVersion: 'No version received yet',
    lastVersion: (version: string) => `version ${version}`,
    nav: 'Author space',
    unverified: 'Unverified source',
  },
  status: {
    pending: 'Awaiting approval',
    approved: 'Published',
    hidden: 'Hidden',
  },
  awaitingFirstVersion: 'Waiting for a first version',
  deck: {
    breadcrumb: 'Breadcrumb',
    guideTitle: 'Put this deck online',
    guideIntro: 'Three steps, from the deck’s GitHub repository:',
    guideSteps: {
      repository: {
        title: 'The repository',
        before: 'Link the deck to its GitHub repository and give the publish job the',
        after:
          ' permission: it then publishes without a secret. Outside GitHub, create a token instead (the ENGRAMI_TOKEN secret).',
        link: 'Link the repository',
        tokenLink: 'Create a token',
      },
      address: {
        title: 'The site address',
        before:
          'In the repository, open Settings → Secrets and variables → Actions, Variables tab, and add the variable',
        after: 'with this value:',
        label: 'Value of ENGRAMI_HUB_URL',
      },
      push: {
        title: 'The push',
        text: 'Push to main: the workflow sends each edition to Engrami. The first version waits for an administrator’s approval.',
      },
    },
    guideLink: 'Read the full guide',
    viewPage: 'View the deck page',
    tagsTitle: 'Tags',
    tagsIntro:
      'Your tags (1 to 5) place the deck in the catalogue. Those the community suggests come on top, 10 at most in all: manage them from the deck’s public page.',
    tagsMissing: 'This deck has no tag yet: add 1 to 5, otherwise it cannot be approved.',
    tagsSave: 'Save the tags',
    tagsSaved: 'Tags saved.',
    stats: {
      title: 'Statistics',
      last30: 'Last 30 days',
      allTime: 'Since the start',
      followers: 'Followers',
      followersHelp: 'Accounts following at least one edition, today.',
      reviews: 'Reviews',
      installs: 'Installs',
      updates: 'Updates',
      active: 'Active installs (estimate)',
      activeHelp: 'Average of the add-on’s daily checks over the last 7 days.',
      unknown: 'Unknown add-on version',
      unknownHelp:
        'Downloads by an older add-on version, which does not say whether it is an install or an update.',
      chartTitle: 'Last 12 weeks',
      chartFollows: 'Edition follows',
      chartCaption:
        'Per week: edition follows at the end of the week, installs, active installs per day (estimate).',
      week: 'Week of',
      showFigures: 'Show the figures',
      byEdition: 'By edition',
      edition: 'Edition',
      none: '—',
    },
    statusHelp: {
      pending:
        'An administrator must approve this deck before it appears in the catalogue. Meanwhile, only you and the administrators see its page: you can preview its cards there and follow it in Anki.',
      approved: 'This deck is published: it appears in the catalogue.',
      hidden: 'This deck is hidden: it no longer appears in the catalogue and is no longer served.',
    },
    awaitingFirstVersionHelp:
      'Publish a first version from your repository: it will then be reviewed before it appears in the catalogue.',
    hiddenReason: 'Reason:',
    editionsTitle: 'Editions and versions',
    noEditions:
      'No version received yet. They will appear here after the first publication by the CI.',
    testAddress: 'Test address, to paste into the add-on:',
    testAddressPattern:
      'Each edition will have its address, to paste into the add-on to test the deck:',
    copyAddress: 'Copy the address',
    versionsCaption: (edition: string) => `Versions received for the ${edition} edition`,
    receivedAt: 'Received',
    version: 'Version',
    notes: 'Notes',
    ciTitle: 'Publish from the CI',
    ciIntro:
      'In the deck’s GitHub repository, open Settings → Secrets and variables → Actions, then add:',
    ciSecret: 'Secret',
    ciSecretValue: 'this deck’s token, only to publish without a linked repository',
    ciVariable: 'Variable',
    ciOutro: 'Then push to main: the workflow’s publish step sends each edition to Engrami.',
    badgeTitle: 'README badge',
    badgeIntro:
      'Paste this snippet at the top of your repository’s README: the badge leads to the deck’s page and shows its followers once the deck is approved.',
    badgeLabel: 'Markdown snippet',
    badgeCopy: 'Copy the snippet',
    badgePreview: 'Badge preview',
    lastUsed: (date: string) => `Token last used: ${date}.`,
    neverUsed: 'The token has not been used yet.',
  },
  github: {
    title: 'GitHub repository',
    intro:
      'Link this deck to its GitHub repository to publish without a token and show a verified source',
    help: 'Install the Engrami App on the deck’s repository. You must be its administrator.',
    start: 'Link the GitHub repository',
    alreadyInstalled: 'I have already installed the App',
    linkedTo: 'Linked to',
    repositoryOf: (repository: string) => `The ${repository} repository on GitHub`,
    publishing: 'Publishing from GitHub',
    branch: 'Branch',
    workflow: 'Workflow file',
    save: 'Save',
    saved: 'Settings saved.',
    noVerifiedBefore: 'No verified publish yet: add',
    noVerifiedAfter: 'to the publish job.',
    snippetLabel: 'The template’s publish job',
    lastVerified: (date: string) => `Last verified publish: ${date}`,
    suggestions: 'Receive learners’ suggestions',
    suggestionsHelp:
      'Engrami opens an issue in this repository for each correction proposed from the deck’s page.',
    unlink: 'Unlink',
    unlinkQuestion:
      'Unlink the repository? Publishing from GitHub stops at once, and learners can no longer send suggestions.',
    unlinkConfirm: 'Yes, unlink',
    cancel: 'Cancel',
    relink: 'Link again',
    unlinked: 'The repository is unlinked.',
    settingsErrors: {
      invalid_branch:
        'This branch name is not valid: 1 to 255 characters, no spaces, and no “refs/” in front.',
      invalid_workflow:
        'This file name is not valid: a .yml or .yaml name (letters, digits, dot, hyphen, underscore) of at most 100 characters, such as deck.yml.',
    },
    broken: {
      uninstalled:
        'The Engrami App is no longer installed on this repository (or lost access to it): suggestions cannot arrive any more.',
      issues_disabled:
        'Issues are disabled on this repository: enable them, or link the deck to another repository.',
    },
    notices: {
      linked: 'The deck is linked to this repository.',
      pick: 'Several repositories qualify: choose the deck’s.',
      'error-state': 'This link has expired or was already used. Start again from this page.',
      'error-denied': 'GitHub did not confirm that you have access to this installation.',
      'error-no_admin_repository':
        'No repository of this installation gives you administrator rights. Only a repository’s administrator can link a deck to it.',
      'error-unavailable': 'GitHub is not answering right now. Try again in a few moments.',
    },
    pickTitle: 'Choose the deck’s repository',
    pickIntro: 'The repositories of the installation you administer:',
    pick: (repository: string) => `Choose ${repository}`,
    pickErrors: {
      state:
        'This choice has expired or was already used. Start again with the “Link the GitHub repository” button.',
      repository:
        'This repository is not in the list. Start again with the “Link the GitHub repository” button.',
    },
  },
  token: {
    title: 'Publish token',
    sectionTitle: 'Publish outside GitHub',
    intro:
      'Outside GitHub Actions (the CLI on your machine, another CI), Engrami recognises the deck by its token. It is shown only once: if it is lost, regenerate one.',
    none: 'This deck has no token.',
    create: 'Create a token',
    revokedState: 'This deck’s token is revoked.',
    verifiedHint:
      'This deck publishes from GitHub without a token: you can revoke this one and delete the ENGRAMI_TOKEN secret.',
    newTitle: 'Your new token',
    warning:
      'Copy this token now: it will not be shown again. Lost? Regenerate it from the deck’s page.',
    where: 'Paste it into the ENGRAMI_TOKEN secret of the deck’s repository.',
    close: 'Close',
    label: 'Publish token',
    copy: 'Copy',
    copied: 'Copied.',
    copyFailed: 'Copy failed: select the text and copy it.',
    hide: 'I have copied the token',
    regenerate: 'Regenerate the token',
    regenerateQuestion:
      'Regenerate the token? The old one stops working at once: the repository’s ENGRAMI_TOKEN secret will need updating.',
    regenerateConfirm: 'Yes, regenerate',
    revoke: 'Revoke the token',
    revokeQuestion:
      'Revoke the token? It will no longer publish this deck; publishing from a linked GitHub repository goes on.',
    revokeConfirm: 'Yes, revoke',
    cancel: 'Cancel',
    revoked: 'The token is revoked. Create one to publish outside GitHub again.',
  },
}

/** The text of a failure the forms show as a whole. */
export const failureText = (messages: DeckMessages, failure: Failure): string =>
  failure === 'signed_out'
    ? messages.common.signedOut
    : failure === 'maintenance'
      ? messages.common.maintenance
      : messages.common.error

/** Visible texts of the author space, FR and EN. */
export const deckMessages = { fr, en } satisfies Record<string, DeckMessages>
