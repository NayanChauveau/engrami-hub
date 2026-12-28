# Engrami hub

Le hub de Engrami : le site où l’on publie et retrouve des decks Anki au format `engrami/1`.
Il est créé à partir du starter de sites (Next.js, TypeScript, Payload CMS et PostgreSQL, déployés
sur le VPS par GitHub Actions avec le kit de déploiement commun, `deploy/`), avec le module
`accounts` (comptes visiteurs). Les valeurs propres au site sont dans `site.config.json` : slug
`engrami-hub`, port 3400, langues `fr` et `en`. Le domaine n’est pas encore choisi :
`engrami.app` est un remplaçant, à changer dans `site.config.json` (`identity.domain`,
`deploy.defaultHost`) avant le premier déploiement. Voir [ARCHITECTURE.md](ARCHITECTURE.md).

**Création et suite** : [STARTER.md](STARTER.md) (registre d’infra-traefik, secrets, premier
déploiement). **Mise à jour depuis le starter** : `pnpm starter:update`, en fusion à trois voies,
sans rien committer ([STARTER.md](STARTER.md), « Mettre à jour un site depuis le starter »).

## Écarts avec l’image du starter

L’image `production` du starter ne contient que Node.js et le serveur Next.js, dans un conteneur
en lecture seule. Le hub y ajoute deux choses, pour vérifier les decks envoyés :

- **Python et le vérificateur `engrami`.** Le hub lance `engrami check --non-strict --json
  <dossier>` et `engrami compat <précédent> <nouveau> --json`, par `python3 -P -c <lanceur>` : le
  lanceur limite l’espace d’adressage du processus à 768 Mio (`RLIMIT_AS`), puis exécute le module
  comme `-m engrami`. La bibliothèque
  demande Python 3.13, que Debian bookworm (la base Node du starter) ne fournit pas : l’interpréteur
  et sa bibliothèque standard sont copiés de l’image officielle `python:3.13.x-slim-bookworm`
  (même version de Debian, version et empreinte épinglées dans le `Dockerfile`), sans pip ni
  ensurepip, IDLE ou Tk. Rien n’est téléchargé avec pip ; l’image `ops` n’a pas Python. Les
  extensions dont la bibliothèque partagée manque à l’image Node sont retirées (`_ssl`,
  `_hashlib`, `_sqlite3`, `_curses`, `readline`, `_gdbm`, et les extensions de test) : leur import
  échoue franchement (`ModuleNotFoundError`), et `hashlib` garde sha256 par son code intégré. Le
  build échoue si une extension restante ne trouve pas une bibliothèque (`ldd`). La bibliothèque
  standard et `engrami` sont compilées au build, le conteneur étant en lecture seule.
- **La bibliothèque est copiée dans le dépôt** (`vendor/engrami`), pas récupérée au build : le
  build reste hors ligne. `node scripts/vendor-engrami.mjs` la recopie depuis le dépôt voisin
  `../engrami` (`cli/src/engrami`, fichiers `.py` et `py.typed` seulement) et note le commit
  source dans `vendor/engrami/SOURCE` ; relancer puis committer pour la mettre à jour. Dans
  l’image, elle est dans `/opt/engrami` (`PYTHONPATH=/opt/engrami`), compilée au build, et
  appartient à root.
- **Un volume en écriture, `hub-files`, monté sur `/data/hub`** (`HUB_DATA_DIR`) : les decks
  envoyés et leurs éditions. Le conteneur `web` reste en lecture seule (`read_only: true`) ; il
  n’écrit que sur ce volume, le volume des médias et les tmpfs du starter. Le dossier appartient à
  l’utilisateur 1001 (un nouveau volume prend son propriétaire). En test, `HUB_DATA_DIR` désigne un
  dossier temporaire.

L’image `production` contient aussi `content/` (les pages du guide des auteurs, lues par le
serveur à l’exécution).

Le smoke des images (`python3 deploy/smoke.py`, extension `deploy/smoke_site.py`) le vérifie sur
l’image construite : version de `engrami`, modules importés par la bibliothèque (sha256 compris),
extensions retirées bien absentes, absence de pip, vérification d’un deck valide et d’un
deck invalide écrits sur `/data/hub`, deck toujours présent après la recréation des conteneurs.
`tests/test_hub_image.py` relit le `Dockerfile` et `docker-compose.prod.yml`.

## Écarts avec le code du starter

Le module `decks` vit dans `src/modules/decks`, mais quelques fichiers du starter ont dû changer.
À reprendre à chaque `pnpm starter:update` :

- **Module `accounts`** : `adapters/payload/Customers.ts` (crochet `beforeDelete` dans la
  transaction de suppression), `module.ts` (les contributions des autres modules lues par
  `extensionsOf`), `server.ts` (`accountLinks`), `ui/AccountView.tsx` et `ui/AccountPage.tsx` (liens
  « Pages de votre compte »), `messages.ts` (leur libellé), et le nouveau `extension.ts` (contrat
  `extensions.accounts` : `beforeCustomerDelete`, `accountLinks`, `visitorName`). Refonte de
  l’interface : `ui/SignInPage.tsx`, `ui/SignInForm.tsx` (état « lien envoyé », mention de la
  création du compte), `ui/DeletedPage.tsx` dans la carte centrée du nouveau `ui/AccountCard.tsx` ;
  `ui/AccountView.tsx` et `ui/AccountActions.tsx` en cartes ; `messages.ts` (`firstTime`,
  `sentTitle`, `otherAddress`) ; tests `tests/accounts.ui.test.tsx` et `tests/e2e/accounts.spec.ts`.
- **En-tête et pied de page communs** (`src/site/PublicShell.tsx`, `SiteChrome.tsx`,
  `HeaderMenus.tsx`, `viewer.ts`) : les routes des pages de module (`compte/*`, `decks`, `d/…`)
  ne réexportent plus la page, elles l’enveloppent dans `shellPage` (un module n’importe pas la
  couche du site) ; `layout.tsx`, `not-found.tsx`, `error.tsx`, `page.tsx` et
  `(legal)/legal-page.tsx` utilisent le cadre ; `src/core/ui/Maintenance.tsx` et les pages du
  module `accounts` (`SignInPage`, `DeletedPage`, `AccountView`) rendent un `<div>`, le `<main>`
  étant celui du cadre ; `src/styles/site.css` (en-tête, menus, pied). Le contrat
  `extensions.accounts` gagne `visitorName` (le pseudo du menu de l’en-tête). L’en-tête lit la
  session sans les cookies de l’administration (`visitorCookies` du nouveau
  `src/core/http/visitor-cookies.ts`) : un administrateur aussi connecté comme visiteur voit son
  menu de visiteur, comme la page de connexion le voit ; l’espace auteur (`signedInCustomer` du
  module `decks`, via `visitorHeaders`) le reconnaît de même.
- **Accueil** (`src/app/(frontend)/[locale]/page.tsx`) : réécrite pour Engrami (textes dans
  `src/site/home-content.ts`, blocs dans `src/site/HomePage.tsx`), elle montre les decks récents
  (`src/modules/decks/ui/RecentDecks.tsx`) : elle appartient donc au module `decks` (`routes` du
  manifeste, pièce `decks` de `starter.json`, qui la retire de `perSite` ;
  `tests/starter-coverage.test.ts` suit). Le global `site-content` n’est plus lu par l’accueil
  (la collection reste). `deploy/smoke_site.py` cherche une phrase de l’accueil sur `/fr` une fois
  le site ouvert ; `src/styles/theme.css` gagne `--code` et `--code-foreground` (extrait du workflow).
  **Attention** : l’accueil étant une route du module `decks`, `pnpm module:remove decks`
  supprimerait aussi `src/app/(frontend)/[locale]/page.tsx` ; il faudrait d’abord redonner un
  accueil au site.
- **Réglages de l’administration devenus sans effet sur les pages** : le nom « Engrami » est dans
  le code (`SITE_NAME` de `src/site/SiteChrome.tsx`, qui sert aussi aux métadonnées de l’accueil),
  si bien que les champs `siteName` et `footerText` du global `site-settings` ne pilotent plus
  l’en-tête ni le pied de page ; les textes de l’accueil sont dans `src/site/home-content.ts` et le
  global `site-content` n’est plus lu par l’accueil. Les champs restent (le seed les remplit) : les
  retirer demanderait une migration. Les emails et la page de maintenance prennent le nom de
  `site.config.json` (`identity.displayName`).
- **Repris d’une version plus récente du starter** (à l’identique, pour le mode sombre et la 404
  rendue sur le serveur) : `src/core/ui/theme/` (`preference.ts`, `ThemeScript.tsx`,
  `InlineScript.tsx`, `ThemeToggle.tsx`), les libellés `theme` de `src/core/i18n/messages.ts`, `ThemeScript` dans le
  `<head>` et `ThemeSync` dans `src/app/(frontend)/[locale]/layout.tsx`,
  `src/app/global-not-found.tsx` et `experimental.globalNotFound` dans `next.config.mjs`, les
  routes `(legal)/` (le `[...slug]/page.tsx` du hub devient `(legal)/legal-page.tsx`), avec
  `tests/theme.test.ts`, `tests/theme.ui.test.tsx`, `tests/legal-routes.test.ts`. Une mise à jour
  depuis le starter ne devrait rien y changer.
- **Styles** : `src/styles/commerce.css` (parcours de commande, retiré avec le module `orders`) est
  supprimé, avec son import dans `src/styles/globals.css` ; les classes de `site.css` qu’aucune
  page n’utilise plus sont retirées, comme les tokens `--art-*` du visuel d’accueil du starter.
- **`src/core/modules/types.ts`** : le commentaire de `routes` dit qu’une route de page peut
  envelopper la page du module dans le cadre du site (`shellPage`), pas seulement la réexporter.
- **Tests du starter adaptés** : `tests/e2e/site.spec.ts` (cadre commun, FR · EN, mode sombre, 404,
  maintenance, liens internes, accessibilité en clair et en sombre, 390 px),
  `tests/public-site.integration.ts` (pages servies par le build de production),
  `tests/smoke_harness.py` (phrase de l’accueil), `tests/starter-coverage.test.ts` ; nouveaux :
  `tests/site-chrome.ui.test.tsx`, `tests/visitor-cookies.test.ts`, `tests/guide.test.ts`.
- **`package.json`** : `markdown-it` (rendu du guide).
- **`tests/e2e/support.ts`** : `pageErrors` (erreurs de script et d’hydratation d’une page),
  `pageOverflow`, et l’administrateur du navigateur gardé dans le dossier de sortie de Playwright
  (un worker relancé après un échec se reconnecte au lieu de recréer le compte).
- **`src/core/site.ts`** : schéma `modules.decks` (`maxUploadBytes`) de `site.config.json`.
- **`src/core/http/csp.ts`** : `frame-src 'self'` sur les pages publiques (cadres de l’aperçu),
  `'none'` dans l’administration.
- **`next.config.mjs`** : la CSP de base saute `/preview/`, et `/d/` reçoit la CSP des fichiers
  servis.
- **`src/app/robots.ts`** : `/d/` et `/preview/` exclus.
- **`tests/theme-contrast.test.ts`** : l’aperçu des notes (`bg-white` du cadre dans `PreviewCarousel.tsx`)
  est exclu de la recherche de couleurs écrites en dur : le document d’une note suppose une page blanche.
- **`src/styles/theme.css`** : palette Engrami (clair et sombre), polices système, rayon, ombre de carte ;
  `tests/theme-contrast.test.ts` en vérifie les valeurs et les contrastes (AA, 3:1 pour bordures et focus),
  dont les pastilles de statut (`brand` sur `secondary`, `destructive` sur `muted`).
- **`docker-compose.prod.yml`** : `HUB_DATA_DIR`, volume `hub-files`, routeur Traefik `-publish`.
- **Guide des auteurs** (`/fr/guide`, `/en/guide`) : pages Markdown dans `content/guide/{fr,en}/`,
  rendues sur le serveur par `src/site/guide` (markdown-it, HTML brut désactivé) et la route
  `src/app/(frontend)/[locale]/guide/[[...slug]]/page.tsx`. Fichiers du starter touchés :
  le nouveau `src/core/i18n/guide.ts` (adresses et ordre des pages, partagés par `SiteChrome.tsx` et
  le module `decks`), `src/app/sitemap.ts` (pages du guide), `Dockerfile` (`content/` copié dans
  l’image `production`, lu à l’exécution).
- **`.github/workflows/ci.yml`** : Python 3.13 pour le groupe `web`.
- **`tests/run.mjs`** : `HUB_DATA_DIR` temporaire, recherche de Python (`HUB_PYTHON`), scénarios
  `decks` et `decks_http`.

Candidats à remonter dans le starter : le point d’extension de `accounts` (`extension.ts`, suppression
et liens du compte), un `frame-src` réglable séparément pour le site public et l’administration, et
un emplacement de configuration par module dans `site.ts` (au lieu d’un schéma ajouté à la main).

**Sauvegarde** : le volume `hub-files` est géré par compose (`engrami-hub-prod_hub-files`), hors
de la liste des volumes du kit de déploiement : la sauvegarde faite avant chaque déploiement ne le
contient pas. La sauvegarde de la nuit d’infra-traefik le contient (`fileVolumes` du site
`engrami-hub` dans `sites.json`), et le test de restauration vérifie que les blobs référencés par la
base sont dans l’archive. Détail : `deploy/OPERATIONS.md`, « Decks ».

## Connexion Anki au compte

Le plugin utilise `POST /api/anki/device`, `POST /api/anki/token`, `GET /api/anki/me` et
`POST /api/anki/revoke`, sans cookie. Les codes expirent après 600 secondes ; le jeton `ena_`
est stocké seulement sous forme de hachage et ne permet pas de publier.
`/{fr,en}/anki/autoriser?code=XXXX-XXXX` demande un accord explicite ;
`/{fr,en}/compte/appareils` liste et révoque les connexions. Les essais de code sont limités
à 30 par minute et par IP. Ces pages sont privées et non indexables.

Fichiers du starter modifiés pour le retour après lien magique :
`src/modules/accounts/ui/SignInPage.tsx`, `SignInForm.tsx`, `page-shell.ts`, le nouveau
`return-path.ts`, `src/modules/accounts/module.ts`, `starter.json` et `tests/return-path.test.ts`.
`next.config.mjs` désactive `Critical-CH` sur les API après l’assemblage `withPayload` :
Chromium rejouait sinon la première navigation d’un nouveau navigateur, consommant deux fois
le lien magique. Les pages et le thème de l’administration gardent leurs en-têtes. Les journaux
Next dev ignorent les URL d’authentification et de réinitialisation (liens à usage unique).
Le paramètre `retour` est validé côté page et côté formulaire ; il reste dans la langue courante.

## Decks suivis

Un visiteur connecté suit une **édition** d’un deck depuis sa page (« Suivre dans Anki », actions
serveur) et retrouve ses suivis dans `/{fr,en}/compte/suivis`. Le plugin les lit avec le jeton
`ena_` : `GET /api/anki/follows` renvoie `{"follows":[…],"revision":"…"}` (chaque suivi : `address`,
`handle`, `deck_id`, `edition`, `name`, `icon`, `state` `available`/`withdrawn`, `followed_at`),
avec `ETag` et `304` sur `If-None-Match` ; `DELETE /api/anki/follows` avec `{"address":"…"}` ne suit
plus (idempotent, `204`). Le plugin n’ajoute jamais de suivi : il n’y a pas de `PUT`. L’identifiant
d’un suivi est l’adresse publique de l’édition (`editionAddress`) ; une adresse d’un autre hôte
n’est jamais reconnue. Un deck masqué reste dans la liste, `withdrawn` ; supprimer le compte
supprime ses suivis. Mêmes règles que la connexion : JSON, `no-store`, sans cookie, 60 requêtes
par minute et par jeton.

## Modération

Un deck a trois états : `pending` (en attente), `approved` (validé) et `hidden` (masqué).

- Le premier envoi d’un deck le laisse **en attente** : il n’est ni dans le catalogue ni indexé, mais
  il est servi au plugin (`X-Robots-Tag: noindex`) et visible de son auteur, qui peut le tester. Les
  versions suivantes d’un deck validé sont publiées directement.
- **Valider / Masquer** : le tableau de bord de l’administration (`/admin`) liste les decks en
  attente (pseudo/deck, date, lien vers la fiche, `index.json`) avec les boutons **Valider** et
  **Masquer**. Ces actions exigent un administrateur connecté avec sa double authentification
  (TOTP) ; un visiteur, même propriétaire du deck, reçoit 403. Elles sont aussi possibles depuis la
  fiche du deck (champs état et raison), avec les mêmes règles.
- **Masquer** exige une raison non vide (affichée sur la page « Deck retiré » et dans la fiche).
  Un deck masqué disparaît du catalogue, ses adresses `/d/…` répondent 410, la publication est
  refusée (410) et sa page répond 404 avec un message « retiré ». Un administrateur peut le valider
  de nouveau (la raison est alors effacée).
- **Suppression de compte** : supprimer un compte visiteur (par lui-même, par un administrateur ou
  par la tâche de nettoyage) révoque les jetons de ses decks, dans la transaction de la
  suppression. Ses decks restent tels quels : un deck validé reste au catalogue et est servi, un
  deck en attente peut encore être validé. Le pseudo reste réservé et s’affiche « (compte
  supprimé) ». Seul un administrateur retire un deck, en le masquant.
- Le pseudo est choisi une fois et ne change plus (un auteur qui s’est trompé s’adresse à un
  administrateur).

## Limites

| Limite | Valeur | Où |
| --- | --- | --- |
| Archive envoyée (compressée) | 100 Mo, `HUB_MAX_UPLOAD_BYTES` ou `modules.decks.maxUploadBytes` | 413 |
| Édition décompressée | 500 MiB et 20 000 fichiers ; chemins de 16 niveaux, 255 octets par segment, 1024 par chemin au plus | 422 |
| `deck.json` | 24 Mio | 422, avant lecture |
| Vérificateur | 768 Mio d’espace d’adressage par processus ; au-delà, « deck.json trop complexe » | 422 |
| Durée d’un envoi | 120 s pour recevoir tout le corps | 408 |
| Decks par auteur | 10, quel que soit leur état | espace auteur |
| Versions d’un deck en attente | 3 au total (toutes éditions) jusqu’à sa validation | 403 |
| Stockage par auteur | 2 Gio : chaque fichier distinct (par contenu) compté une fois par auteur, y compris les fichiers envoyés d’avance et pas encore publiés | 403 |
| Requête `publish-missing` | 50 000 entrées, corps de 8 Mio au plus ; 60 par deck et par 10 minutes | 422, 413, 429 |
| Lot de médias (`publish-media`) | 100 Mo compressés (le client en envoie 90 au plus), 20 000 fichiers, 10 Mio par fichier, 500 MiB décompressés ; 30 lots par deck et par 10 minutes | 413, 422, 429 |
| Publications simultanées | 2 par processus ; les autres attendent 30 s, puis 503 + `Retry-After` | application |
| Publications par deck | 120 par 10 minutes (en mémoire, remis à zéro au redémarrage) | 429 |
| Publications par IP | 30 par minute, rafale 10 | routeur Traefik `-publish` |
| Service `/d/…` | aucune limite Traefik (le plugin ne réessaie pas sur 429) | — |

## API de publication

`POST /api/publish/<édition>` (module `decks`) reçoit l’archive `tar.gz` d’une édition compilée,
envoyée par la CI d’un auteur avec `Authorization: Bearer <jeton du deck>` (commande `publish` de
l’Action Engrami). La réponse est toujours du JSON :
`{"status", "version", "notes", "warnings": [...], "errors": [{"where", "message"}]}`, avec
`status` = `published`, `already_published`, `pending_review`, `unchanged` ou `rejected`.

- Contrôles, dans l’ordre : jeton (401), limite par deck (429, `Retry-After`), deck masqué (410),
  édition de l’adresse (422), taille (413), envoi reçu en 120 s (408), décompression sûre et disposition `deck.json` +
  `media/<fichier>` (422), `engrami check --non-strict` (422, une erreur par ligne), `deck.id` et
  `deck.edition` (409), version `dev` (422), version déjà reçue (200 `already_published` si mêmes
  fichiers, sinon 409), contenu identique à la dernière version de l’édition (200 `unchanged` avec
  cette version, rien n’est écrit : `deck.json` sans `deck.version` ni `deck.generator`, en JSON
  canonique, plus les médias par sha256, `versions.contentSha256`), quotas de l’auteur (403 : 3 versions pour un deck en attente, 2 Gio par
  auteur), `engrami compat` avec la dernière version (409 si cassant, avertissement
  si un champ est ajouté à la fin). Puis les fichiers vont dans `HUB_DATA_DIR/blobs`, et
  l’édition, la version et la dernière version sont écrites dans une seule transaction.
- L’envoi est copié dans `HUB_DATA_DIR/tmp/publish-<uuid>`, toujours supprimé ensuite. Taille
  maximale : `HUB_MAX_UPLOAD_BYTES`, sinon `modules.decks.maxUploadBytes` (100 Mo).
- Le vérificateur est lancé par `HUB_PYTHON` (par défaut `python3`), Python 3.13 au moins, avec la
  bibliothèque sur `PYTHONPATH` (`/opt/engrami` dans l’image, `vendor/engrami` en local), sans
  les secrets du site dans son environnement. Les tests trouvent `python3.14`, `python3.13` ou
  `python3` s’il est assez récent (ou `HUB_PYTHON`) ; la CI installe Python 3.13 pour le groupe `web`.
- Limites de débit : 120 envois par deck et par 10 minutes dans l’application (en mémoire, par
  processus : un redémarrage la remet à zéro), et 30 par minute et par IP (rafale 10) par le
  routeur Traefik `-publish`, distinct du routeur `-auth` (5 par minute) pour qu’une CI publie
  plusieurs éditions d’affilée.
- La maintenance du site ne bloque pas la publication : les auteurs publient avant l’ouverture.
- Ressources bornées : un `deck.json` de plus de 24 Mio est refusé (422) avant d’être lu. Le hub ne
  le lit d’abord que pour trouver `deck.edition` (lecture linéaire, sans construire le document) ;
  il ne l’analyse qu’après l’accord du vérificateur, pour ne jamais tenir deux copies en mémoire. Le
  vérificateur tourne avec 768 Mio d’espace d’adressage : s’il manque de mémoire (`MemoryError`,
  code de sortie 3 du lanceur), la réponse est 422 « deck.json is too complex » ; s’il est tué ou
  échoue autrement, 500 journalisé (`publish_failed`). Sous macOS, qui ne sait pas abaisser
  `RLIMIT_AS`, le développement tourne sans cette limite ; sous Linux (l’image), son échec arrête
  le vérificateur. Au plus 2 publications sont traitées à la fois par processus, les suivantes
  attendent une place 30 s puis reçoivent 503 avec `Retry-After`. Un corps qui n’est pas reçu en
  entier dans les 120 s est coupé (408, fichiers temporaires supprimés), pour qu’un envoi lent ne
  garde pas une place. Un envoi interrompu par le client est journalisé en avertissement et
  nettoyé.
- Quotas : 10 decks par auteur (création refusée au-delà, message dans l’espace auteur) ; un deck en
  attente reçoit au plus 3 versions, toutes éditions confondues, jusqu’à sa validation (403, entrée
  `quota`) ; un auteur stocke au plus 2 Gio, somme de la taille de ses fichiers distincts (par contenu) : un
  fichier repris d’une version, d’une édition ou d’un deck à l’autre compte une seule fois. Les
  fichiers envoyés d’avance comptent dès leur réception. Un fichier que détient aussi un autre
  auteur est payé par chacun : le hub ne déduit rien d’un fichier déjà connu, ce qui révélerait
  qu’il le possède. Le quota est vérifié avant d’enregistrer (403, entrée `quota`) ; pour une
  édition, seuls les octets pas encore détenus s’ajoutent. Une nouvelle exécution d’une version déjà reçue reste
  `already_published`. Les contrôles précèdent l’écriture : deux envois simultanés peuvent dépasser
  d’une version (une par place de publication). Constantes dans
  `src/modules/decks/domain/quotas.ts`.
- La dernière version d’une édition est toujours la dernière reçue : l’enregistrement verrouille la
  ligne de l’édition (`SELECT … FOR UPDATE`) et vérifie que la dernière version est encore celle
  comparée par `compat`. Sinon, les contrôles 8 et 9 reprennent une fois contre la nouvelle ; si elle
  change encore, 409 « réessayer ».
- La date de dernière utilisation du jeton n’est notée qu’après la limite de débit et le contrôle
  du deck masqué.

## Médias envoyés une seule fois

Le hub garde chaque fichier une seule fois, par son contenu (sha256), et le partage entre les
versions, les éditions et les decks. Le client (`engrami publish`, l’Action) peut donc envoyer les
médias d’avance, puis publier des éditions « légères ». Les archives complètes décrites plus haut
continuent de fonctionner sans changement : leurs fichiers deviennent des détentions de l’auteur,
comptées une fois.

- `POST /api/publish-missing` (JSON, `Authorization: Bearer <jeton du deck>`) :
  `{"media": [{"sha256": "<64 hex minuscules>", "size": <entier, 10 Mio au plus>}, …]}` (50 000
  entrées au plus, corps de 8 Mio au plus). Réponse 200 : `{"missing": ["<sha256>", …]}`, les
  entrées que l’auteur ne détient pas, dans l’ordre demandé, chacune une fois. Un fichier détenu
  seulement par un autre auteur est donné comme manquant : la réponse ne révèle rien sur lui.
- `POST /api/publish-media` (`Content-Type: application/gzip`, jeton) : un `tar.gz` de fichiers
  réguliers à la racine, chacun nommé par le sha256 de ses octets. Le hub recalcule chaque hash et
  refuse (422, rien n’est gardé) un fichier dont les octets ne correspondent pas à son nom.
  Réponse 200 : `{"status": "stored", "received": N, "new": N, "errors": []}`.
- Refus, au format de la publication (`{"status": "rejected", …, "errors": [{"where", "message"}]}`) :
  401 `token`, 429 `rate` (avec `Retry-After`), 410 `deck`, 503 `server` (avec `Retry-After`),
  413 ou 408 `archive`, 422 (`archive`, `body`, `media[i]` ou le sha256 fautif), 403 `quota` (le lot
  porterait l’auteur au-delà de 2 Gio ; seuls les fichiers pas encore détenus comptent).
- Une édition légère contient `deck.json` et seulement les médias que le client n’a pas envoyés
  d’avance (ou aucun). Le hub lit `media[]` dans `deck.json` : chaque nom doit être dans l’archive
  ou détenu par l’auteur, sinon 422 (`media/<fichier>`). Une nouvelle exécution d’une édition
  légère déjà reçue reste `already_published`. Si un fichier envoyé d’avance expire pendant la
  publication, 409 `media` : « Some media expired while publishing. Re-run the workflow. » ; le
  client relance alors le cycle `missing`, envoi, publication une fois.
- Un fichier envoyé d’avance que aucune version n’utilise est gardé 7 jours (depuis son dernier
  usage par `publish-missing`), puis supprimé par la tâche quotidienne `decks-media-gc`
  (04:00 UTC), qui retire aussi les blobs orphelins de plus de 24 h. Le ramasse-miettes ne
  supprime jamais un fichier qu’une version référence.
- Un client qui reçoit 404 à `publish-missing` (hub plus ancien) envoie des archives complètes.

## Service au plugin

Chaque deck est servi dans la structure « Publishing layout » du format, sous
`<base>` = `https://<domaine>/d/<pseudo>/<deck-id>` : `<base>/index.json` (`engrami-index/1`,
construit à partir de la dernière version de chaque édition, trié par édition, écrit comme
`make_index.py` du template), `<base>/<édition>/deck.json` et `<base>/<édition>/media/<fichier>`
(nom en encodage pourcentage). L’apprenant colle `<base>/<édition>/` dans le plugin.

- `ETag` = sha256 des octets servis, 304 sur `If-None-Match` (liste, `*`, comparaison faible).
  `Cache-Control: public, max-age=300` pour `index.json` et `deck.json`, `public,
  max-age=31536000, immutable` pour les médias. Pas de requêtes partielles (`Range`).
- Les fichiers sont lus en flux depuis `HUB_DATA_DIR/blobs`. Un média est cherché exactement sous
  `media/<nom>` dans la liste des fichiers de la version : aucun chemin n’est construit à partir de
  l’adresse.
- Médias : type déduit de l’extension par une liste fermée (images, son, vidéo, polices, CSS, JSON,
  texte), sinon `application/octet-stream`, jamais `text/html`. CSP `default-src 'none'; frame-ancestors 'none'; sandbox`
  (posée aussi dans `next.config.mjs`, dont les en-têtes l’emportent sur ceux de la route),
  `nosniff` et `Content-Disposition: inline; filename*=UTF-8''…`.
- Deck en attente : servi avec `X-Robots-Tag: noindex`. Deck masqué : 410. Pseudo, deck, édition ou
  fichier inconnus : 404, la même réponse JSON minimale dans tous les cas.
- Comme la publication, ce service reste ouvert pendant la maintenance : un auteur teste son deck
  avant l’ouverture du site.
- Le test HTTP lance le vrai code du plugin (`engrami/addon`, dépôt cloné à côté, ou
  `ENGRAMI_ADDON_SRC`) contre le serveur de test ; sans ce dépôt, il est sauté avec un message.

## Catalogue, page de deck et aperçu

- **Catalogue** `/{fr,en}/decks?q=&lang=&page=` : decks validés seulement, 20 par page, une ligne
  par deck (l’édition dans la langue du visiteur, sinon la première par code). La recherche porte
  sur le nom et la description, sans casse ni accents : un texte replié (`summary.search`) est
  calculé à la publication, sans extension Postgres. `lang` filtre sur la sous-étiquette
  principale des langues des éditions.
- **Page de deck** `/{fr,en}/d/<pseudo>/<deck-id>?edition=` : licence, page d’accueil, éditions et
  leurs adresses à copier, nombre de notes, dernière version, description Markdown (rendue en
  éléments React, jamais en HTML de l’auteur, lecture linéaire, coupée à 20 000 caractères), aperçu et historique. Deck en attente : 404 sauf
  pour son auteur. Deck masqué : page « Deck retiré », avec le statut 404 (une page Next.js ne peut
  pas répondre 410 ; les adresses `/d/…` du plugin répondent bien 410).
- **Aperçu** : 5 notes au plus (une par type de note d’abord), choisies à la publication et
  gardées dans `versions.preview`. Une note dont les champs dépassent 20 000 caractères, ou un type
  de note dont la CSS ou un modèle les dépasse, est laissé de côté. Les modèles, les textes à trous
  et les références aux médias (`[sound:…]`, `url(…)`) sont lus par des parcours linéaires, sans
  expression régulière à retour arrière. Chaque face est un document à part,
  `/preview/<pseudo>/<deck-id>/<édition>/<n>/<front|back>`, servi avec la CSP
  `default-src 'none'; img-src <base>/<édition>/media/; media-src <base>/<édition>/media/; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors 'self'`
  (répétée sans `sandbox` dans un `<meta>` en tête du document, avec `lang` et `<title>`)
  et affiché dans `<iframe sandbox="allow-scripts">` : le HTML et le JavaScript des cartes
  tournent dans une origine opaque, sans accès aux cookies ni aux pages du site. Faute de
  `script-src`, cette CSP bloque en fait les scripts des cartes. `next.config.mjs` exclut
  `/preview/` de sa CSP de base, dont les en-têtes remplaceraient ceux de la route. Les pages
  publiques autorisent `frame-src 'self'` pour ces cadres.
- `robots.txt` exclut `/d/` et `/preview/` ; le catalogue et les pages de deck restent indexables
  (selon `PUBLIC_INDEXING`).

## Prérequis

- Node.js 24 (`nvm use`, version de référence dans `.nvmrc`).
- pnpm 11.28.2 via Corepack.
- Docker avec le moteur démarré.

Payload 3.90.2 et Next.js 16.4.6 sont verrouillés ensemble ; vérifier leur compatibilité avant
toute mise à jour. L’adaptateur PostgreSQL de Payload utilise Drizzle ORM en interne ; les
modèles sont définis dans Payload.

## Démarrer en local

```sh
pnpm install --frozen-lockfile
pnpm dev:setup
pnpm dev
```

`pnpm dev:setup` (`scripts/dev-setup.mjs`) prépare un clone neuf en une commande, et peut être
relancé : il crée `.env` depuis `.env.example` avec un `PAYLOAD_SECRET` généré s’il n’existe ni
`.env` ni `.env.local` (jamais d’écrasement : un fichier existant est utilisé tel quel, `.env.local`
en priorité), démarre PostgreSQL, applique les migrations, remplit les contenus de démonstration,
décoche « Site en maintenance » dans la base locale et crée l’administrateur local
`admin@local.test`, dont le mot de passe s’affiche (un nouveau à chaque lancement). Il refuse une
`DATABASE_URL` qui n’est pas une base locale dont le nom finit par `_dev`. Ne jamais versionner
`.env` ni `.env.local`.

**Double authentification en local.** `pnpm dev:setup` ajoute `PAYLOAD_TOTP_LOCAL_DEV_BYPASS=true`
au fichier d’environnement : sous `pnpm dev`, les administrateurs se connectent alors avec leur
seul mot de passe. Le contournement n’existe que si les quatre conditions sont réunies
(`localDevelopmentWithoutTotp`, `src/core/admin/totp.ts`) : `NODE_ENV=development` (`next dev` ;
jamais un build ni un serveur de production, ni la suite de tests hors de l’étape qui vérifie ce
mode pour un visiteur sur `/admin`), une base PostgreSQL sur
`localhost`, `127.0.0.1` ou `::1`, un nom de base finissant par `_dev`, et ce drapeau à `true`.
L’image Docker tourne en `NODE_ENV=production` et le drapeau n’apparaît dans aucun fichier de
déploiement (`tests/admin-access.test.ts`). Retirer la ligne pour tester l’enrôlement TOTP en local.

Pas à pas, sans le script : `cp .env.example .env.local` (puis `PAYLOAD_SECRET` remplacé par
`openssl rand -hex 48`), `pnpm db:start`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.

- Site : http://localhost:3400 (redirige vers `/fr`)
- Administration : http://localhost:3400/admin
- État de la connexion BDD : http://localhost:3400/api/health

PostgreSQL écoute sur `127.0.0.1:5435` (base `engrami_hub_dev`, identifiants de développement
uniquement ; 5434 est le port du starter, pour que les deux tournent en même temps). `pnpm db:stop`
arrête la base sans supprimer ses données ; éviter
`docker compose down -v`, qui efface le volume.

`pnpm db:seed` remplit les contenus absents (accueil, réglages, pages légales avec des textes
d’exemple de `src/site/legal-placeholders.ts`) et ne modifie jamais un contenu existant ; il ne
crée aucun compte (l’administrateur local vient de `pnpm dev:setup`).

**Catalogue de démonstration** (module `decks`). `pnpm seed:catalogue` remplit la base locale avec
24 decks approuvés (25 éditions) : six langues, licences, tailles (petit, moyen, grand), dates,
suivis, avis, tags d’auteur et tags de la communauté (un accepté par l’auteur, un en attente, un
montré par trois propositions), plus un deck en attente et un deck masqué, qui ne doivent jamais
apparaître. Il passe par les cas d’usage du module (vérificateur de publication compris, d’où
`HUB_PYTHON` et `PYTHONPATH` du fichier d’environnement), puis reconstruit le modèle de lecture
(`catalogue_entries`, `tag_counts`). Il se relance sans rien dupliquer et refuse toute base autre
qu’une base locale dont le nom finit par `_dev` (`tests/support/seed-catalogue.ts`). Ses comptes
se connectent vraiment : un lien de connexion demandé pour `seed-catalogue-auteur-olivia@example.test`
(l’autrice de « Verbes irréguliers anglais ») ou `seed-catalogue-lecteur-verbes-irreguliers-fr-0@example.test`
(un abonné) arrive dans la boîte locale (`ACCOUNTS_TEST_MAILBOX`) et ouvre ce compte, ses decks et
ses suivis.

**Comptes visiteurs en local** (module `accounts`). Le mode email simulé n’envoie rien et n’écrit
jamais un lien dans les journaux. Pour se connecter en local, ajouter au fichier d’environnement
`ACCOUNTS_TEST_MAILBOX=storage/accounts-mailbox.jsonl` (ignoré en production) : chaque email
visiteur y est ajouté sur une ligne JSON ; demander un lien sur `/fr/compte/connexion`, puis ouvrir
l’`url` de la dernière ligne (`tail -n 1 storage/accounts-mailbox.jsonl`). Le lien sert une fois,
pendant 15 minutes.

Sur une base sans administrateur, ouvrir `/admin/create-first-user`, ou lancer
`pnpm admin:create` (saisie masquée, 12 caractères minimum). `pnpm admin:reset-password`
réinitialise le mot de passe d’un administrateur existant et efface sa clé TOTP.

## Migrations

La synchronisation automatique du schéma est désactivée. Le dépôt part d’une seule migration
initiale. Après modification des modèles :

```sh
pnpm db:migrate:create nom_de_la_modification
# Relire les fichiers générés dans src/migrations avant application.
pnpm db:migrate
pnpm generate:types
pnpm generate:importmap
```

La suite de tests vérifie qu’une base vide migrée correspond exactement au schéma attendu par
Payload (`tests/migrations.integration.ts`).

## Vérifications

```sh
pnpm test
```

La commande prépare et nettoie une base PostgreSQL isolée et les serveurs de test : domaine,
architecture, composants React, types, lint, scripts de déploiement, intégration PostgreSQL,
build de production, API HTTP, navigateur (Chromium) et budget de performance Lighthouse.
Docker doit être démarré. Voir [TESTING.md](TESTING.md) et la boucle rapide `pnpm test:unit`.
Le budget de performance seul : `pnpm test --group=performance` (environ 1 min 30). En CI, il ne
tourne pas à chaque push : `performance.yml` le mesure chaque nuit si `main` a changé, ou à la main.

## Déploiement

Toutes les écritures sur le VPS passent par GitHub Actions ; le DNS est géré à la main chez le
fournisseur. Voir [deploy/README.md](deploy/README.md) (secrets, volumes, séquence de
déploiement) et [deploy/OPERATIONS.md](deploy/OPERATIONS.md). Le kit (`deploy/KIT.sha256`) est
identique octet pour octet dans chaque site ; `tests/test_kit_parity.py` le vérifie. Le site doit
aussi être inscrit dans le registre `sites.json` du dépôt `infra-traefik` (sauvegardes,
supervision, contrôles). Socle de sécurité commun : `docs/security-baseline.md` du dépôt
`infra-traefik`.

## Mesure d’audience (facultative)

Désactivée par défaut. Pour l’activer, ajouter dans `site.config.json` l’Umami auto-hébergé de
l’infrastructure (`infra-traefik`, README, « Statistiques (Umami) ») et l’identifiant du site créé
dans Umami (public, pas un secret) :

```json
"analytics": { "host": "https://stats.fontus.fr", "websiteId": "<uuid du site dans Umami>" }
```

`null` ou absent : rien n’est chargé. Validation : origine `https` sans chemin, UUID
(`src/core/site.ts`). Le script n’est rendu que par le build de production, sur les pages publiques
(`src/core/ui/Analytics.tsx`, jamais sur `/admin` ni les API), avec le nonce de la requête ; la
CSP de ces pages ajoute alors l’hôte à `script-src` et `connect-src` (`src/core/http/csp.ts`).
Options : `data-do-not-track`, `data-domains` (domaine du site et `www.`), et un filtre
(`src/core/http/analytics.ts`) qui ne garde que les paramètres `utm_*` des adresses (pas de
`data-exclude-search`, qui retirerait aussi les campagnes) et n’envoie jamais les pages privées
déclarées par `privatePaths` (aucune sur le hub, qui n’a pas le module de commandes).
Sans cookie, pas de bannière ; décrire la mesure dans la politique de confidentialité avant de l’activer, durée de conservation comprise : les
données sont gardées 25 mois puis supprimées par la purge mensuelle d’`infra-traefik` (phrase à
reprendre : « Ces statistiques sont conservées 25 mois, puis supprimées automatiquement. » / “These
statistics are kept for 25 months, then deleted automatically.”). Les tests navigateur sur le build
de production répondent à la place de l’hôte (`tests/support/analytics-stub.ts`).

## Sécurité du back-office

- Verrouillage d’un compte après 5 échecs de connexion pendant 10 minutes ; mot de passe de 12
  caractères minimum.
- Limite de 5 tentatives par minute et par IP sur la connexion, la réinitialisation et les codes
  TOTP, appliquée par Traefik (labels `<slug>-auth` dans `docker-compose.prod.yml`).
- **Double authentification (TOTP) obligatoire** pour chaque administrateur (`payload-totp`
  épinglé en 3.0.7, `src/core/admin/totp.ts`), appliquée côté serveur. À l’enrôlement, enregistrer
  aussi la clé dans le gestionnaire de mots de passe : il n’y a pas de codes de secours.
- **Téléphone perdu :** un autre administrateur réinitialise la double authentification depuis
  la fiche du compte ; un lien de nouveau mot de passe (24 heures, usage unique) est envoyé ou
  affiché une seule fois. En dernier recours : `pnpm admin:reset-password` ou le workflow
  **Reset admin password**.
- **Invitations :** formulaire **Inviter un administrateur** dans **Administrateurs** ; lien à
  usage unique valable 24 heures, jamais journalisé.

Les règles TypeScript et ESLint sont décrites dans [CODE_QUALITY.md](CODE_QUALITY.md), le
système de design dans [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
