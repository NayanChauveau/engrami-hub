# Publier avec GitHub

Ce guide vous emmène de zéro à un deck en ligne, sans savoir coder. Comptez une demi-heure pour un premier deck en ligne, installation des outils comprise ; le reste, c’est le temps d’écrire vos notes. Il vous faut une adresse e-mail, un navigateur et un ordinateur où installer quelques outils gratuits.

## 1. GitHub, en deux mots

[GitHub](https://github.com) est un site gratuit qui héberge des projets sous forme de dossiers de fichiers, appelés **dépôts**. Pour un deck, il apporte trois choses :

- il **garde l’historique** de chaque modification (qui a changé quoi, et quand) ;
- il permet à d’autres de **proposer des corrections** ;
- il sait **lancer des tâches automatiques** à chaque modification, dans un onglet appelé **Actions**. C’est ce qui vérifie votre deck et l’envoie sur ce site.

Un peu de vocabulaire, que vous croiserez sur GitHub :

| Mot | Ce que c’est |
| --- | --- |
| Dépôt (*repository*) | Le dossier en ligne qui contient votre deck. |
| Commit | Une modification enregistrée, avec un petit message qui la décrit. |
| Clone | Une copie du dépôt sur votre ordinateur. |
| Push | L’envoi de vos commits de votre ordinateur vers GitHub. |
| `main` | La version principale du dépôt. Chaque commit envoyé sur `main` publie une nouvelle version du deck. |
| Workflow | La liste des tâches automatiques lancées à chaque commit. |

## 2. Créer un compte GitHub

1. Ouvrez [github.com/signup](https://github.com/signup).
2. Saisissez votre adresse e-mail, un mot de passe et un nom d’utilisateur, puis suivez les étapes (GitHub envoie un code par e-mail pour vérifier l’adresse).
3. Choisissez l’offre gratuite (*Free*) si on vous le demande : elle suffit largement.

## 3. Créer votre deck à partir du modèle

Plutôt que de partir d’une page blanche, vous copiez un modèle (*template*) qui contient déjà tout le nécessaire : la structure des fichiers, des notes d’exemple et la vérification automatique.

1. Ouvrez le modèle : [github.com/NayanChauveau/engrami-template](https://github.com/NayanChauveau/engrami-template).
2. Cliquez sur le bouton vert **Use this template**, puis sur **Create a new repository**.
3. Donnez un nom à votre dépôt, par exemple `deck-capitales`. Laissez-le **Public** : tout le monde pourra lire votre deck et proposer des corrections.
4. Cliquez sur **Create repository**.

<!-- capture: le bouton vert « Use this template » sur la page du modèle, menu ouvert sur « Create a new repository » -->

Vous avez maintenant votre propre dépôt, avec ces dossiers et fichiers :

| Élément | Rôle |
| --- | --- |
| `engrami.yaml` | La carte d’identité du deck : identifiant, nom, description, icône, éditions. |
| `cards/` | Vos notes, dans un ou plusieurs fichiers. |
| `media/` | Les images et les sons utilisés par vos notes. |
| Le reste | Les outils qui fabriquent et vérifient le deck. Vous n’avez pas à y toucher. |

## 4. Modifier le deck sur votre ordinateur

Le deck est un dossier de fichiers texte. Le plus simple pour y travailler : copier le dépôt sur votre ordinateur (un **clone**), y modifier les fichiers, puis renvoyer vos modifications sur GitHub (un **push**).

### Installer les outils, une fois pour toutes

- [Git](https://git-scm.com/downloads), qui copie le dépôt et enregistre vos modifications ;
- [GitHub CLI](https://cli.github.com), pour vous connecter à GitHub depuis votre ordinateur : lancez une fois `gh auth login` et suivez les étapes ;
- [uv](https://docs.astral.sh/uv/), qui lance les vérifications du modèle et installe le reste à la première utilisation.

### Copier le dépôt

Dans un terminal, avec votre nom d’utilisateur et le nom de votre dépôt :

```sh
git clone https://github.com/votre-nom/deck-capitales.git
cd deck-capitales
```

Le dossier du deck est maintenant sur votre ordinateur. Deux façons de le modifier, au choix.

### Avec un agent d’IA

Un agent de code, comme Claude Code ou tout agent qui sait travailler dans un dépôt Git, modifie les fichiers à votre place, lance les vérifications du modèle et fait les commits. Lancez-le dans le dossier du deck et dites-lui ce que vous voulez, par exemple « Dans engrami.yaml, appelle le deck Capitales d’Europe » ou « Ajoute dix notes sur les capitales d’Europe du Nord ». Le fichier `AGENTS.md` du modèle lui donne la disposition des fichiers, les règles et les commandes. Relisez ses modifications avant qu’elles partent sur GitHub : l’auteur, c’est vous.

Comment travailler ainsi, avec des exemples de demandes : [Écrire un deck avec une IA](/fr/guide/ecrire-un-deck-avec-une-ia).

### À la main, dans un éditeur

Ouvrez le dossier dans un éditeur de code, par exemple [VS Code](https://code.visualstudio.com) (gratuit) : il colore les fichiers YAML et affiche les numéros de ligne. Modifiez les fichiers, enregistrez-les, puis, dans le terminal :

```sh
uv run compile --validate-only
git add .
git commit -m "Nom du deck"
git push
```

- `uv run compile --validate-only` vérifie les fichiers sans rien écrire. Une erreur s’affiche avec son fichier et sa ligne (`cards/europe.yaml:12: …`) : corrigez, puis relancez la commande.
- `git commit` enregistre vos modifications avec un court message, et `git push` les envoie sur `main`, sur GitHub.

VS Code sait aussi faire le commit et le push depuis son panneau **Source Control** (*Contrôle de code source* s’il est en français).

<!-- capture: le dossier du deck ouvert dans VS Code, le terminal affichant uv run compile --validate-only -->

À chaque push sur `main`, le workflow vérifie le deck (vous le verrez à l’étape 9). Tant que le deck n’est pas relié à ce site, il ne publie rien : le job **publish** se termine par un avertissement (*Nothing published*) qui donne l’adresse où le relier, sans croix rouge. Vous pouvez faire autant d’essais que vous voulez.

> **Note**
> Pour corriger un mot, le site de GitHub suffit : ouvrez le fichier dans votre dépôt, cliquez sur l’icône en forme de crayon (**Edit this file**), corrigez, puis cliquez sur **Commit changes**.

### Les fichiers YAML

Les fichiers du deck sont écrits en **YAML**, un format texte fait pour être lu par des humains. Les règles à connaître :

- chaque ligne est de la forme `clé: valeur` ;
- **les espaces en début de ligne comptent** : ils indiquent ce qui est rangé sous quoi. Utilisez des espaces, jamais de tabulations, et gardez le même décalage pour les éléments d’un même niveau ;
- une ligne qui commence par `- ` est un élément d’une liste ;
- une ligne qui commence par `#` est un commentaire, ignoré ;
- si un texte contient `:` ou commence par un caractère spécial, mettez-le entre guillemets : `"Question : pourquoi ?"`.

## 5. Donner son identité au deck

Ouvrez `engrami.yaml` et modifiez-le comme à l’étape 4 :

```yaml
id: capitales-europe
name:
  fr: Capitales d’Europe
  en: European capitals
icon: 🏛️
description:
  fr: Les capitales des pays d’Europe, avec leur carte.
  en: The capitals of European countries, with their map.
editions: [fr, en]
license: CC-BY-4.0
```

- `id` est l’identifiant du deck : lettres minuscules, chiffres et tirets. Vous le donnerez aussi au site à l’étape 7.
- `editions` liste les langues que vous publiez. Une seule langue ? Écrivez `editions: [fr]`, et un nom simple : `name: Capitales d’Europe`.
- `icon` est facultatif : un seul emoji, affiché à côté du deck dans le catalogue.

> **Attention**
> Choisissez `id` et les codes d’`editions` avec soin : une fois le deck publié, ils ne doivent plus changer. Les modifier ferait perdre leur progression à tous les apprenants. Le nom, la description et l’icône, eux, peuvent changer à tout moment.

## 6. Écrire vos notes

Ouvrez `cards/hello.yaml` pour voir des exemples. Le modèle appelle les notes `cards` : chaque note est un bloc qui commence par `- id:`.

```yaml
cards:
  - id: capitale-france
    type: basic
    fr:
      front: Quelle est la capitale de la France ?
      back: Paris
    en:
      front: What is the capital of France?
      back: Paris
```

- `id` identifie la note, de façon unique dans tout le deck. **Ne le changez plus une fois publié.**
- `type` donne la sorte de note : `basic` (question et réponse), `reversed` (dans les deux sens), `cloze` (texte à trous) ou `mcq` (choix multiple). Exemples dans [Le format en détail](/fr/guide/format).
- Un bloc `fr:` et un bloc `en:` donnent le texte de chaque édition. Une note sans bloc pour une édition n’y figure pas.

Pour démarrer, remplacez les notes d’exemple `hello-…` par les vôtres. Vous pouvez répartir vos notes dans plusieurs fichiers du dossier `cards/`, par thème : créez par exemple `cards/europe.yaml`.

Pour une image : copiez le fichier dans le dossier `media/`, puis écrivez dans le texte de la note `![Description de l’image](media/carte-france.png)`.

## 7. Créer le deck sur ce site

1. **Connectez-vous** avec le bouton **Connexion** en haut de la page : saisissez votre adresse e-mail et ouvrez le lien reçu. Il n’y a pas de mot de passe ; le lien sert une fois et expire au bout de 15 minutes.
2. **Choisissez votre pseudo** dans l’**Espace auteur**. Il apparaît dans l’adresse de tous vos decks et **ne peut plus être changé ensuite** : de 3 à 30 caractères, lettres minuscules, chiffres et tirets.
3. Cliquez sur **+ Nouveau deck** et saisissez l’identifiant du deck : exactement la valeur de `id` dans votre `engrami.yaml`. Choisissez aussi de 1 à 5 **tags** (des mots qui décrivent le deck, comme « anatomie » ou « JLPT N5 », séparés par une virgule ou Entrée) : ils servent à le retrouver dans le catalogue. Validez avec **Créer le deck**.

Aucun jeton n’est affiché, et il n’en faut pas : un deck publié depuis son dépôt GitHub n’a besoin d’aucun secret.

Vous pourrez modifier les tags plus tard dans l’espace auteur. Les personnes qui suivent votre deck peuvent aussi vous en proposer : vous les acceptez ou les refusez depuis la page du deck (un tag proposé par 3 personnes s’affiche de lui-même, et vous pouvez toujours le retirer).

> **Note**
> Vous publiez ailleurs que depuis GitHub Actions (votre ordinateur, un autre service d’intégration continue) ? Il faut alors un jeton : créez-le sur la page du deck, sous **Publier hors de GitHub**, avec **Créer un jeton**. Voir [Publier sans GitHub](/fr/guide/publier-sans-github).

## 8. Relier le dépôt à ce site

Il n’y a rien à copier, ni secret ni réglage : Engrami reconnaît le workflow de votre dépôt grâce à GitHub, et le modèle publie déjà sur ce site. Il ne reste qu’à relier le deck à son dépôt.

Dans votre espace auteur, ouvrez la page du deck. Dans la section **Dépôt GitHub**, cliquez sur **Relier le dépôt GitHub** et suivez les étapes : installez l’App Engrami sur le dépôt (ou cliquez sur **J’ai déjà installé l’App**), autorisez-la, puis choisissez le dépôt. Il faut être **administrateur** du dépôt.

<!-- capture: la section « Dépôt GitHub » de la page du deck avec le bouton « Relier le dépôt GitHub » -->

Une fois le dépôt relié, **Publier depuis GitHub** est activé, pour la branche par défaut du dépôt et le fichier de workflow `deck.yml` ; vous pouvez changer les deux dans la même section.

Chaque version publiée ainsi est **vérifiée** : la page du deck affiche **Source vérifiée**, avec le commit. Seul un dépôt relié est présenté comme la source du deck.

### Un dépôt créé avec un ancien modèle

Le modèle publie dans un job à part, `publish`, le seul autorisé à demander à GitHub son identité (la permission `id-token: write`). Un dépôt plus ancien publie depuis son job `build` avec le secret `ENGRAMI_TOKEN` : il continue de publier ainsi, sans vérification. Pour publier vérifié, remplacez l’étape de publication de `.github/workflows/deck.yml` par ce job, après le job `build` (la page du deck le donne, prêt à copier, dans la section **Dépôt GitHub**) :

```yaml
  publish:
    needs: build
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: deck
          path: dist
      - uses: NayanChauveau/engrami/action@v0
        with:
          command: publish
          path: dist
```

Le job `build` doit se terminer en enregistrant le deck compilé avec `actions/upload-artifact@v4` (nom `deck`, chemin `dist/`), comme le fait le modèle. Ne donnez pas `id-token: write` au job `build`. Une fois que le deck publie vérifié, révoquez son jeton sur la page du deck et supprimez le secret `ENGRAMI_TOKEN`.

## 9. Publier et suivre la publication

Relier le dépôt ne lance rien : il faut une nouvelle exécution du workflow. Ouvrez l’onglet **Actions** de votre dépôt, cliquez sur la dernière exécution du workflow **Deck**, puis sur **Re-run all jobs** (en haut à droite). La page du deck, dans votre espace auteur, y mène avec **Ouvrir les Actions du dépôt**. Ensuite, chaque push sur `main` publie de lui-même.

Dans l’onglet **Actions**, chaque push (ou relance) apparaît comme une exécution du workflow **Deck** :

- un rond jaune : en cours ;
- une coche verte : tout s’est bien passé ;
- une croix rouge : une étape a échoué (voir l’étape 10).

<!-- capture: l’onglet Actions avec une exécution réussie (coche verte) et une exécution en échec (croix rouge) -->

En cliquant sur une exécution, vous voyez ses jobs : **build** lance les tests, compile le deck (*Compile the deck*) et le vérifie ; **publish** l’envoie ensuite à ce site, une fois par édition. En cliquant sur un job, vous voyez ses étapes une à une.

Après la première publication :

- le deck est **en attente de validation** : un administrateur le relira avant qu’il apparaisse dans le catalogue ;
- vous pouvez déjà le **tester** : la page du deck, dans votre espace auteur, affiche l’adresse de chaque édition avec un bouton pour la copier. Collez-la dans Anki, dans **Outils › Engrami › Ajouter**.

Ensuite, chaque push sur `main` publie une nouvelle version, qui arrive chez les apprenants. Relancer une exécution déjà réussie ne crée pas de doublon : le site répond que cette version est déjà publiée.

## 10. Corriger une erreur de vérification

Une croix rouge n’a rien de grave : rien n’a été publié, la version précédente reste en ligne. Pour trouver la cause :

1. ouvrez l’exécution en échec dans l’onglet **Actions**, puis le job marqué d’une croix rouge (**build** ou **publish**) ;
2. dépliez l’étape marquée d’une croix rouge et lisez les dernières lignes : le message dit ce qui ne va pas, et souvent où.

Les messages sont en anglais. Une erreur dans vos fichiers ressemble à ceci, avec le fichier et le numéro de ligne :

```text
cards/europe.yaml:12: ...
```

Ouvrez ce fichier, allez à la ligne indiquée (votre éditeur affiche les numéros à gauche), corrigez, vérifiez avec `uv run compile --validate-only`, puis faites un commit et un push : une nouvelle exécution démarre. Lancée avant chaque push, cette même commande repère la plupart de ces erreurs sur votre ordinateur.

Les causes les plus fréquentes :

| Ce que vous voyez | Que faire |
| --- | --- |
| Une erreur YAML près d’une ligne | Vérifiez les espaces en début de ligne et mettez entre guillemets les textes qui contiennent `:`. |
| Un identifiant refusé | Uniquement des lettres minuscules, des chiffres et des tirets simples, sans espace ni accent. |
| Un identifiant en double | Chaque note doit avoir un `id` différent dans tout le deck. |
| Un fichier introuvable dans `media/` | Vérifiez l’orthographe exacte du nom, majuscules et extension comprises. |
| Un choix multiple refusé | Une note `mcq` a au moins deux choix, dont exactement un avec `correct: true`. |
| `Nothing published: This repository is not linked to Engrami yet` (avertissement, sans croix rouge) | Le dépôt n’est pas encore relié : reliez-le (étape 8), puis relancez l’exécution avec **Re-run all jobs**. |
| `Invalid GitHub OIDC token` (401) | Engrami a refusé d’échanger l’identité GitHub du workflow contre un jeton de publication : vérifiez que l’étape de publication de `.github/workflows/deck.yml` ne donne pas d’autre adresse dans `hub-url` (sans `hub-url`, elle publie sur ce site), puis relancez avec **Re-run jobs**. |
| `This repository is not linked to the deck…` | Le dépôt a déjà été relié, mais ne l’est plus à ce deck : reliez-le à nouveau (étape 8), réactivez **Publier depuis GitHub** dans la section **Dépôt GitHub** du deck, ou vérifiez que l’`id` de `engrami.yaml` est celui du deck. |
| `No credentials to publish` | Le job de publication n’a pas la permission `id-token: write` : donnez-la comme à l’étape 8, ou reliez d’abord le dépôt. |
| `Invalid or revoked publish token` | Seulement avec un secret `ENGRAMI_TOKEN` : le jeton a été régénéré ou révoqué. Publiez depuis le dépôt relié et supprimez le secret, ou copiez un nouveau jeton dans le secret. |
| `deck.id … does not match the deck of this token` | L’`id` de `engrami.yaml` diffère de l’identifiant du deck créé sur ce site : ils doivent être identiques. |
| `This deck awaits approval and already has 3 versions` | Un deck en attente reçoit au plus 3 versions : attendez la validation, puis publiez à nouveau. |
| `Too many publish requests` | Patientez quelques minutes, puis relancez l’exécution avec **Re-run jobs**. |

Une erreur dans le job **publish** vient de ce site ; le tableau des réponses possibles est dans [Publier sans GitHub](/fr/guide/publier-sans-github#les-reponses-d-engrami).

> **Note**
> Une modification de la structure d’un type de note déjà publié (retirer, renommer ou réordonner ses champs) est refusée, pour protéger la progression des apprenants. Cela ne concerne que ceux qui modifient les types de notes du compilateur (`compiler/notetypes.py`) : écrire vos notes ou changer leur `type` ne touche pas à cette structure. Voir [Le format en détail](/fr/guide/format#ce-qui-casse-la-compatibilite).

## 11. Ajouter le badge à votre README

Le badge **Follow on Engrami** se place en haut du fichier `README.md` de votre dépôt : il mène à la page du deck sur ce site, où chacun peut le suivre dans Anki, et affiche le nombre d’abonnés une fois le deck validé.

1. Dans votre espace auteur, ouvrez la page du deck : la section **Badge du README** donne l’extrait prêt à copier, avec le bouton **Copier l’extrait**.
2. Ouvrez `README.md` dans votre dépôt et modifiez-le comme à l’étape 4 : collez l’extrait sur la première ligne, sous le titre, puis faites un commit et un push.

L’extrait a cette forme, avec votre pseudo et l’identifiant du deck :

```markdown
[![Follow on Engrami](https://engrami.app/badge/votre-pseudo/capitales-europe.svg)](https://engrami.app/fr/d/votre-pseudo/capitales-europe)
```

Tant que le deck attend sa validation, ou s’il est masqué, le badge reste neutre et n’affiche aucun chiffre. GitHub garde l’image en cache : le nombre d’abonnés se met à jour en une heure environ.
