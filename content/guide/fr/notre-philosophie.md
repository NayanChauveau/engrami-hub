# Notre philosophie

Un deck solide se construit sur l’ordinateur, avec de vrais outils, puis se publie ; Anki sert à réviser. C’est le choix d’Engrami, expliqué ici en deux minutes.

## Le deck se fabrique sur l’ordinateur

C’est là que se trouvent tous les outils : un éditeur de texte, Git, des scripts, des agents d’IA, la synthèse vocale pour les sons, la génération d’images, les outils qui préparent les médias. L’auteur écrit la source de son deck avec ceux qu’il préfère, puis la publie sur Engrami, [avec GitHub](/fr/guide/publier-avec-github) ou [sans GitHub](/fr/guide/publier-sans-github). Les apprenants ne reçoivent que le résultat, dans Anki.

## Anki sert à réviser

Pour suivre un deck Engrami, l’apprenant n’a besoin que de l’extension Engrami, qui se contente de recevoir les mises à jour. Fabriquer ou corriger des notes est le travail de l’auteur, dans la source : l’apprenant n’a pas besoin d’une autre extension pour cela.

Certaines extensions rendent de vrais services. Mais ce n’est pas en modifiant des notes dans Anki que se bâtit un deck solide : c’est en travaillant sa source, avec un historique, une relecture et des vérifications.

## Le vrai GitHub, pas une copie dans Anki

Engrami ne met pas un GitHub dans Anki : il se sert du vrai. L’historique de chaque modification, les *pull requests* pour proposer une correction, la relecture avant de fusionner, les tests qui vérifient le deck à chaque changement. Tout ce qui se fait pour du code se fait pour un deck, y compris [l’écrire avec une IA](/fr/guide/ecrire-un-deck-avec-une-ia), sur la source et avec une relecture.

Anki garde ce qu’il fait de mieux : faire réviser au bon moment, sans rien perdre de la progression quand le deck change.

## Libre et ouvert

- **Un format ouvert**, `engrami/1`, décrit dans [Le format en détail](/fr/guide/format) et vérifiable par n’importe qui avec `engrami check`.
- **La source chez l’auteur**, dans un dépôt qui lui appartient : il peut le copier, le déplacer ou le publier ailleurs.
- **Aucun enfermement** : l’extension, la bibliothèque et ce site sont open source, et Engrami est gratuit.
