// Wording of Payload's French administration where the stock translation reads as a machine's
// (« Créer un(e) nouveau ou nouvelle », « Bloc bascule », « Paramètres de Payload »). Payload merges
// these keys over its own (i18n.translations in src/core/payload/config.ts); every other key stays.

export const adminTranslations = {
  fr: {
    authentication: {
      successfullyUnlocked: 'Compte déverrouillé.',
    },
    fields: {
      addNew: 'Ajouter',
      addNewLabel: 'Ajouter : {{label}}',
      chooseFromExisting: 'Choisir un fichier déjà importé',
      chooseLabel: 'Choisir : {{label}}',
      toggleBlock: 'Ouvrir ou fermer',
      uploadNewLabel: 'Téléverser : {{label}}',
    },
    general: {
      created: 'Créé le',
      createdAt: 'Créé le',
      createNew: 'Ajouter',
      createNewLabel: 'Ajouter : {{label}}',
      creating: 'Création',
      creatingNewLabel: 'Création : {{label}}',
      deletedCountSuccessfully: '{{count}} supprimé(s) : {{label}}.',
      deletedSuccessfully: 'Supprimé.',
      descending: 'Décroissant',
      editing: 'Modification',
      locale: 'Langue du contenu',
      locales: 'Langues du contenu',
      none: 'Aucun',
      noResults: 'Rien pour le moment, ou rien ne correspond aux filtres choisis.',
      noResultsDescription: 'Rien pour le moment, ou rien ne correspond aux filtres choisis.',
      noResultsFound: 'Aucun élément.',
      payloadSettings: 'Préférences de l’administration',
      successfullyCreated: 'Enregistré : {{label}}.',
      successfullyDuplicated: 'Copie créée : {{label}}.',
      titleDeleted: 'Supprimé : « {{title}} ».',
      updatedSuccessfully: 'Enregistré.',
      updatedLabelSuccessfully: 'Enregistré : {{label}}.',
    },
    version: {
      noRowsFound: 'Aucun élément.',
      restoredSuccessfully: 'Restauré.',
    },
  },
} as const
