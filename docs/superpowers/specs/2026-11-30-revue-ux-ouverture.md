# Revue UX avant ouverture d'engrami.app (2026-11-30)

Revue faite sur le site (local et production) le 30/11, validée par le propriétaire (« fais un plan
d'implémentation pour tout ça »). Objectif : qu'un nouvel apprenant comprenne et réussisse le
parcours « installer l'extension → connecter Anki → suivre un deck » sans aide, et que le site soit
publiable légalement.

## Bloquant avant ouverture

1. Pages légales : remplacer les textes d'exemple (mentions légales, confidentialité) par de vrais
   textes pour un hub gratuit avec comptes, e-mails et appareils connectés.
2. Pas de « Conditions générales de vente » (héritage e-commerce) : à la place, des **conditions
   d'utilisation** (comptes, contenus publiés par les auteurs, modération).
3. « Installer l'extension » doit mener à une vraie installation (AnkiWeb), pas au code sur GitHub.

## Parcours apprenant

4. Le parcours principal partout (accueil, catalogue, guide, page d'un deck) est : connecter Anki une
   fois, puis « Suivre dans Anki ». Le copier-coller d'adresse passe au second plan.
5. Page d'un deck : « Suivre » en principal ; l'adresse, « Copier » et les étapes manuelles repliées
   sous « Ou ajouter à la main ».
6. Bug : un visiteur connecté arrivé par un lien extérieur voit « Se connecter pour suivre » alors que
   son nom est affiché dans l'en-tête. La lecture de la session pour l'affichage doit être la même que
   celle de l'en-tête.
7. Un guide pour les apprenants (installer l'extension, connecter Anki, suivre, ne plus suivre),
   distinct du guide des auteurs. Retirer « une page d'installation en un clic arrive bientôt ».
8. Page « Mon compte » : les decks suivis d'abord, l'espace auteur ensuite ; « Se déconnecter de tous
   mes appareils » devient un libellé qui ne se confond pas avec les Anki connectés.
9. Une seule navigation pour toutes les pages du compte, avec les mêmes libellés partout.

## Espace auteur

10. Un deck qui n'a encore rien reçu : « En attente de la première version », pas « En attente de
    validation ».
11. Création d'un deck dans une **modale** qui affiche le jeton une seule fois (« copiez-le
    maintenant, il ne sera plus affiché ») ; même modale pour « Régénérer le jeton ». Le composant
    modale va d'abord dans site-starter.
12. Pas de mot interne « hub » dans les textes ; « la CI » et `deck.id` restent pour les auteurs.

## Finitions

13. Français : « extension » (le mot d'Anki), jamais « plugin ».
14. Langues affichées partout par leur nom (« Français »), jamais par leur code.
15. Retirer l'aide sous la recherche (« sans tenir compte des majuscules… »).
16. Filtres de langue : la langue de la page d'abord.
17. Page 404 et page d'erreur : pas de flèche de lien externe (↗) sur un lien interne (starter).
18. Page de maintenance : pas de liens de navigation dans l'en-tête (starter).

(Le point « virgules parasites » de la revue est retiré : ce sont des pauses pour lecteurs d'écran,
invisibles à l'écran.)
