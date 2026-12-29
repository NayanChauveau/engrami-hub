# Modération des decks

Deux moments : la relecture de la première version d’un deck (panneau « Decks en attente » du
tableau de bord), et les signalements (panneau « Decks signalés »). Les conditions d’utilisation
(« Modération », « Signaler un contenu ») disent aux auteurs et aux visiteurs ce qui suit ; ce
document est la façon de faire de l’éditeur.

## Relire une première version : la liste

Elle vise d’abord les decks riches en images (médecine, anatomie, langues illustrées), où le
risque est le plus grand : des planches de manuels ou des captures de cours payants.

Ouvrir la page du deck (aperçu des cartes) et son dépôt s’il en a un, puis :

1. **Feuilleter l’aperçu.** Regarder une vingtaine de cartes réparties dans le deck, pas
   seulement les premières.
2. **Repérer les images qui viennent d’un livre ou d’une ressource payante.** Indices :
   - planches au style homogène d’un éditeur (Netter, Gray, Sobotta, Kamina, Moore…), légendes
     numérotées, mise en page de manuel, numéros de figure (« Fig. 12-4 ») ;
   - filigranes, logos, mentions « © », noms d’éditeurs (Elsevier, Thieme, Wolters Kluwer,
     Masson…) ou de sites payants (Amboss, UWorld, Osmosis, Lecturio, Kenhub, Complete
     Anatomy…), en bas ou dans un coin de l’image ;
   - captures d’écran d’un cours en ligne, d’un PDF, d’une vidéo, avec l’interface visible ;
   - photos d’un livre ouvert (pages courbes, ombres), scans ;
   - sons repris d’un cours, d’une méthode de langue ou d’un livre audio.
   Une recherche d’image inversée sur deux ou trois images suspectes lève souvent le doute.
3. **Lire la licence et la description.** Une licence libre (CC BY-SA…) ne couvre que ce que
   l’auteur a le droit de partager : elle ne rend pas libres des images de manuel.
4. **Sans doute :** valider (« Valider »).
5. **En cas de doute, demander les sources à l’auteur** (par e-mail, depuis l’adresse de
   contact) avant de valider : d’où viennent les images et les sons, et sous quelle licence.
   Sont acceptables : ses propres créations, des images du domaine public, sous licence libre
   compatible (Wikimedia Commons, Servier Medical Art, OpenStax, Radiopaedia selon la licence
   de chaque cas), ou une autorisation écrite du titulaire des droits. Le deck reste en attente
   pendant ce temps.
6. **Si l’auteur ne peut pas montrer ses droits** (pas de réponse sous quinze jours, sources
   introuvables ou non libres) : masquer le deck (« Masquer ») avec une raison claire, par
   exemple « Images reprises d’un manuel protégé (Netter, Atlas d’anatomie), sans autorisation
   de l’éditeur. Retirez-les ou remplacez-les par des images libres, puis écrivez-nous ». La
   raison est visible dans l’espace auteur. Une version corrigée, sans ces images, peut être
   validée ensuite (le deck masqué peut être rétabli depuis sa fiche).

## Traiter un signalement

Chaque nouveau signalement arrive par e-mail à l’« Email de l’équipe » (réglages du site) : il
donne le deck et le motif, jamais le contact ni le détail, qui ne sont que dans l’administration.

1. **Rapidement** : idéalement sous 48 heures, plus vite pour un contenu manifestement illicite
   (haine, données personnelles exposées).
2. **Vérifier** : ouvrir le deck, chercher l’œuvre citée (pour le droit d’auteur, comparer
   quelques images à l’œuvre), lire les précisions. Le signalant peut être recontacté à
   l’adresse donnée.
3. **Si le signalement tient** : « Masquer le deck », avec une raison que l’auteur comprendra.
   Tous les signalements ouverts de ce deck sont traités d’un coup ; le deck quitte le catalogue
   et n’est plus distribué. Répondre au signalant si une adresse a été donnée.
4. **Sinon** : « Ignorer ». Le deck reste tel quel.
5. **Contestation** : l’auteur écrit à l’adresse de contact. S’il montre ses droits, ou une fois
   le deck corrigé, le rétablir depuis sa fiche (statut « approved »).
6. **Récidive** : un auteur dont un deck a déjà été masqué pour contrefaçon ou contenu illicite
   et qui en publie de nouveau peut voir son compte supprimé (conditions d’utilisation). Garder
   trace de la décision dans la raison du masquage.

Un signalement traité perd l’adresse du signalant (tout de suite), puis est supprimé un an plus
tard ; une adresse jamais traitée est effacée au bout de 180 jours (tâche quotidienne
`decks-reports-purge`).

À venir, hors de ce lot : bloquer l’empreinte (sha256) d’un média retiré, pour qu’il ne puisse
pas être republié.

## Suggestions de corrections (« Suggérer une correction »)

Un apprenant connecté propose une correction d’une carte ; l’application GitHub d’Engrami ouvre
une issue **publique** sur le dépôt que l’auteur du deck a lié. Rien d’autre de l’apprenant n’y
figure que le nom qu’il a saisi. La fonction est éteinte tant que les quatre secrets
`DECKS_GITHUB_APP_*` (production seule) ne sont pas posés ; en préproduction elle n’existe pas.

**Signaler** : le pied de l’issue renvoie vers « Signaler un abus », ouvert à quiconque a lu
l’issue (le lien contient un jeton propre à la suggestion, sans compte). Une note facultative,
que seul l’éditeur voit, peut l’accompagner. Chaque signalement prévient l’éditeur par e-mail
(sans la note) et rejoint la file d’administration « Suggestions signalées », avec le deck, le
lien de l’issue et le nombre de suggestions du compte.

1. **Lire** : ouvrir l’issue et la note. Une correction mal intentionnée ou hors sujet se juge
   sur l’issue ; ce que le compte a envoyé d’autre se voit à son nombre de suggestions.
2. **Ignorer** : le signalement est clos, le compte peut continuer à suggérer.
3. **Bloquer le compte** : avec une raison, le compte ne peut plus suggérer de corrections (il voit
   « Vous ne pouvez plus suggérer de corrections »). Tous les signalements ouverts sur ses
   suggestions sont traités d’un coup. Un compte supprimé ne peut plus être bloqué : il n’y a
   plus rien à bloquer.
4. **L’issue** reste sur GitHub : la fermer ou la supprimer est l’affaire de l’auteur du deck, qui
   en est propriétaire. Engrami ne la modifie plus.

**Conservation** (tâche quotidienne `decks-suggestions-purge`) : le lien d’une suggestion avec le
compte est effacé après 90 jours, ou à la suppression du compte ; la ligne (sans le texte proposé,
jamais gardé) est supprimée au bout d’un an, avec le signalement et sa note qui en sont des colonnes (traité ou non) ; le blocage d’un compte (motif et date) est supprimé avec le compte.
