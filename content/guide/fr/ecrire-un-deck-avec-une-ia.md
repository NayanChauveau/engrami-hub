# Écrire un deck avec une IA

Un deck Engrami est un dépôt de fichiers texte : une IA peut l’écrire, le corriger et le traduire comme on fait évoluer du code, par des propositions que vous relisez avant de les publier. Les apprenants reçoivent des notes propres dans Anki, sans extension d’IA, sans clé d’API et sans coût à chaque révision.

## Pourquoi travailler sur la source

- **Le deck reste dans sa source.** Les notes sont écrites dans les fichiers du dépôt (`cards/*.yaml`) ; Anki n’en reçoit que le résultat. L’IA travaille donc sur la source, une fois pour tout le monde, et non dans l’Anki de chaque apprenant.
- **Chaque changement est relu.** L’IA propose ses modifications dans une *pull request* : vous voyez exactement les lignes ajoutées ou changées, puis vous acceptez, corrigez ou refusez.
- **Chaque changement est vérifié.** Les tests du modèle et la vérification `engrami check` tournent sur chaque pull request, avant que rien ne soit publié.
- **Les apprenants n’ont rien de plus à installer.** Ni extension d’IA, ni clé d’API, ni facture à chaque révision : seul l’auteur se sert de l’IA, au moment d’écrire. C’est moins cher, et c’est la façon dont on travaille déjà sur du code.

Le choix derrière cette façon de faire est expliqué dans [Notre philosophie](/fr/guide/notre-philosophie).

## Ce qu’il vous faut

- **Un dépôt de deck créé depuis le modèle** [engrami-template](https://github.com/NayanChauveau/engrami-template) et relié à ce site : c’est tout l’objet de [Publier avec GitHub](/fr/guide/publier-avec-github). Le modèle contient un fichier `AGENTS.md`, la consigne que lisent les agents : la disposition des fichiers, les quatre types de notes, les règles à ne jamais enfreindre et les commandes à lancer.
- **Un agent de code**, c’est-à-dire une IA qui lit et modifie les fichiers d’un dossier et y lance des commandes : par exemple Claude Code, avec un abonnement Claude. Tout agent qui sait travailler dans un dépôt Git convient.
- **Le dépôt sur votre ordinateur**, copié avec `git clone`, et [uv](https://docs.astral.sh/uv/), qui installe le reste au premier lancement.

L’agent lance ces commandes depuis la racine du dépôt :

```sh
uv run compile --validate-only
uv run compile
uv run engrami check dist
uv run pytest
```

- `uv run compile --validate-only` vérifie les fichiers YAML sans rien écrire : à lancer après chaque changement. Une erreur s’affiche avec son fichier et sa ligne (`cards/europe.yaml:12: …`).
- `uv run compile` fabrique le deck dans `dist/<édition>/deck.json`, et `uv run engrami check dist` le vérifie au format `engrami/1`, comme le fait la CI.
- `uv run pytest` lance les tests du modèle.

La publication, elle, ne demande rien à l’agent : le workflow **Deck** du modèle teste, compile et vérifie le deck sur chaque pull request, puis publie chaque édition sur Engrami à chaque commit sur `main`, donc à chaque pull request fusionnée.

## Le déroulé

1. **Demandez un changement à l’agent**, dans le dossier du dépôt : ajouter des notes sur un thème, corriger des erreurs signalées, traduire une édition, ajouter des images.
2. **L’agent modifie les fichiers source** : `cards/*.yaml` pour les notes, `media/` pour les images, `engrami.yaml` pour une nouvelle édition. Il lance `uv run compile --validate-only` et corrige jusqu’à ce que tout passe.
3. **Il ouvre une pull request** sur GitHub, depuis une branche à part. Le workflow Deck la vérifie : une coche verte apparaît sur la pull request quand tout passe.
4. **Vous relisez le diff**, dans l’onglet **Files changed** de la pull request : chaque note ajoutée ou modifiée, ligne par ligne. Demandez des corrections à l’agent, ou faites-les vous-même.
5. **Vous fusionnez** avec **Merge pull request**. Le commit arrive sur `main` et le workflow publie la nouvelle version.
6. **Les apprenants la reçoivent** dans Anki : les nouvelles notes s’ajoutent, les notes corrigées sont mises à jour en gardant leurs révisions.

> **Note**
> Suivant `AGENTS.md`, l’agent ajoute les nouvelles notes avec `status: draft` : elles ne sont pas publiées. Une fois relues, passez-les à `status: reviewed` (ou demandez-le à l’agent) dans la même pull request, avant de fusionner.

## Exemples de demandes

Ajouter des notes sur un thème :

```text
Lis AGENTS.md et CONTENT_GUIDELINES.md. Ajoute 20 notes sur les fleuves d’Europe dans cards/europe.yaml, en fr et en en, avec de nouveaux identifiants qui suivent ceux du fichier. Vérifie chaque fait sur une source fiable et cite tes sources dans la description de la pull request. Lance uv run compile --validate-only, corrige les erreurs, puis ouvre une pull request.
```

Corriger un fichier :

```text
Relis cards/anatomie.yaml : erreurs de fait, fautes, questions ambiguës. Corrige-les sans changer aucun id. Ouvre une pull request qui donne, pour chaque note modifiée, son id, l’ancien texte, le nouveau et la raison.
```

Traduire une édition :

```text
Ajoute l’édition es : ajoute es à editions dans engrami.yaml, puis un bloc es: à chaque note qui a un bloc en:, traduit depuis l’anglais. Ne change aucun id et ne touche pas aux blocs fr: et en:. Lance uv run compile, puis ouvre une pull request.
```

## Les bonnes pratiques

- **Relisez chaque note.** L’IA se trompe : une date, un chiffre, une nuance, une question à deux réponses. Vous restez l’auteur, et ce que vous fusionnez arrive chez tous les apprenants.
- **Gardez les identifiants.** L’`id` du deck, les codes d’édition et l’`id` de chaque note ne changent jamais une fois publiés : c’est ce qui garde l’historique des apprenants. Vérifiez dans le diff qu’aucune ligne `- id:` n’a été modifiée ou supprimée.
- **Un thème par pull request.** Vingt notes sur un thème se relisent en quelques minutes ; trois cents notes sur dix thèmes ne se relisent pas vraiment.

## Les limites

- **On ne modifie pas un deck depuis Anki, et c’est voulu.** Le deck n’a qu’une source, le dépôt : c’est ce qui garantit que tous les apprenants ont la même version, relue et vérifiée. Un apprenant qui repère une erreur la signale à l’auteur, par exemple avec le formulaire *Card problem* des *issues* du dépôt.
- **Les vérifications portent sur la forme, pas sur le fond.** Elles contrôlent le YAML, les identifiants, les médias et les choix multiples ; la justesse d’une réponse, seule votre relecture la garantit.
- **L’agent travaille sur votre ordinateur**, dans une copie du dépôt : ce déroulé demande d’installer Git, uv et l’agent, comme l’explique [Publier avec GitHub](/fr/guide/publier-avec-github#4-modifier-le-deck-sur-votre-ordinateur).
