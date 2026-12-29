# UX review before engrami.app opens (2026-11-30)

Review done on the site (local and production) on 30/11, approved by the owner (« fais un plan
d'implémentation pour tout ça », "make an implementation plan for all of this"). Goal: a new
learner understands and completes the "install the add-on → connect Anki → follow a deck" journey
without help, and the site can legally be published.

## Blocking before opening

1. Legal pages: replace the sample texts (legal notice, privacy) with real texts for a free hub
   with accounts, emails and connected devices.
2. No « Conditions générales de vente » (terms of sale, an e-commerce legacy): instead, **terms of
   use** (accounts, content published by authors, moderation).
3. « Installer l'extension » must lead to a real installation (AnkiWeb), not to the code on GitHub.

## Learner journey

4. The main journey everywhere (home, catalogue, guide, deck page) is: connect Anki once, then
   « Suivre dans Anki ». Copying and pasting the address moves to the background.
5. Deck page: « Suivre » as the main action; the address, « Copier » and the manual steps folded
   under « Ou ajouter à la main ».
6. Bug: a signed-in visitor arriving from an outside link sees « Se connecter pour suivre » while
   their name is shown in the header. Reading the session for display must be the same as the
   header's.
7. A guide for learners (install the add-on, connect Anki, follow, unfollow), separate from the
   authors' guide. Remove « une page d'installation en un clic arrive bientôt » ("a one-click
   install page is coming soon").
8. « Mon compte » page: followed decks first, the author space next; « Se déconnecter de tous mes
   appareils » becomes a label that cannot be confused with the connected Ankis.
9. A single navigation for all the account pages, with the same labels everywhere.

## Author space

10. A deck that has received nothing yet: « En attente de la première version » ("waiting for the
    first version"), not « En attente de validation » ("awaiting approval").
11. Creating a deck in a **dialog** that shows the token only once (« copiez-le maintenant, il ne
    sera plus affiché », "copy it now, it will not be shown again"); the same dialog for
    « Régénérer le jeton ». The dialog component goes into site-starter first.
12. No internal word « hub » in the texts; « la CI » and `deck.id` stay for authors.

## Finishing touches

13. French: « extension » (Anki's word), never « plugin ».
14. Languages shown everywhere by their name (« Français »), never by their code.
15. Remove the help under the search (« sans tenir compte des majuscules… »).
16. Language filters: the page's language first.
17. 404 page and error page: no external-link arrow (↗) on an internal link (starter).
18. Maintenance page: no navigation links in the header (starter).

(The review's « virgules parasites » point, stray commas, is withdrawn: they are pauses for screen
readers, invisible on screen.)
