# Deck moderation

Two moments: the review of a deck's first version (« Decks en attente » panel on the dashboard),
and reports (« Decks signalés » panel). The terms of use (« Modération », « Signaler un contenu »)
tell authors and visitors what follows; this document is how the publisher does it.

## Reviewing a first version: the checklist

It targets image-heavy decks first (medicine, anatomy, illustrated languages), where the risk is
highest: plates from textbooks or screenshots of paid courses.

Open the deck's page (card preview) and its repository if it has one, then:

1. **Browse the preview.** Look at about twenty cards spread across the deck, not just the first
   ones.
2. **Spot images that come from a book or a paid resource.** Clues:
   - plates in a publisher's consistent style (Netter, Gray, Sobotta, Kamina, Moore…), numbered
     captions, textbook layout, figure numbers (« Fig. 12-4 »);
   - watermarks, logos, « © » notices, publisher names (Elsevier, Thieme, Wolters Kluwer,
     Masson…) or paid sites (Amboss, UWorld, Osmosis, Lecturio, Kenhub, Complete
     Anatomy…), at the bottom or in a corner of the image;
   - screenshots of an online course, a PDF or a video, with the interface visible;
   - photos of an open book (curved pages, shadows), scans;
   - sounds taken from a course, a language method or an audiobook.
   A reverse image search on two or three suspicious images often settles the question.
3. **Read the licence and the description.** A free licence (CC BY-SA…) only covers what the
   author has the right to share: it does not make textbook images free.
4. **No doubt:** approve (« Valider »).
5. **If in doubt, ask the author for sources** (by email, from the contact address) before
   approving: where the images and sounds come from, and under what licence. Acceptable are: their
   own creations, public domain images, images under a compatible free licence (Wikimedia
   Commons, Servier Medical Art, OpenStax, Radiopaedia depending on the licence of each case), or
   written permission from the rights holder. The deck stays pending in the meantime.
6. **If the author cannot show their rights** (no answer within fifteen days, sources that cannot
   be found or are not free): hide the deck (« Masquer ») with a clear reason, for
   example « Images reprises d’un manuel protégé (Netter, Atlas d’anatomie), sans autorisation
   de l’éditeur. Retirez-les ou remplacez-les par des images libres, puis écrivez-nous ». The
   reason is visible in the author space. A corrected version, without these images, can be
   approved afterwards (the hidden deck can be restored from its record).

## Handling a report

Each new report arrives by email at the « Email de l’équipe » (site settings): it gives the deck
and the reason, never the contact or the details, which are only in the administration.

1. **Quickly**: ideally within 48 hours, faster for clearly illegal content (hate, exposed
   personal data).
2. **Check**: open the deck, look up the cited work (for copyright, compare a few images with the
   work), read the details. The reporter can be contacted again at the address given.
3. **If the report holds up**: « Masquer le deck », with a reason the author will understand.
   All open reports on this deck are handled at once; the deck leaves the catalogue and is no
   longer distributed. Reply to the reporter if an address was given.
4. **Otherwise**: « Ignorer ». The deck stays as it is.
5. **Appeal**: the author writes to the contact address. If they show their rights, or once the
   deck is corrected, restore it from its record (status « approved »).
6. **Repeat offence**: an author whose deck has already been hidden for infringement or illegal
   content and who publishes such content again may have their account deleted (terms of use).
   Keep a record of the decision in the hiding reason.

A handled report loses the reporter's address (immediately), then is deleted one year later; an
address never handled is erased after 180 days (daily task `decks-reports-purge`).

Coming later, outside this batch: blocking the fingerprint (sha256) of a removed media file, so
that it cannot be published again.

## Fix suggestions (« Suggérer une correction »)

A signed-in learner suggests a fix to a card; the Engrami GitHub app opens a **public** issue on
the repository the deck's author has linked. Nothing else about the learner appears in it but the
name they entered. The feature is off as long as the four `DECKS_GITHUB_APP_*` secrets
(production only) are not set; in pre-production it does not exist. The deploy refuses a secret
with a line break, so the private key is set as the .pem in base64, on one line:

```bash
base64 -i <fichier>.pem | tr -d '\n' | gh secret set DECKS_GITHUB_APP_PRIVATE_KEY -R NayanChauveau/engrami-hub
```

An unreadable key turns the feature off and logs `DECKS_GITHUB_APP_PRIVATE_KEY illisible` (by name,
never its value).

**Reporting**: the issue footer links to « Signaler un abus », open to anyone who has read the
issue (the link contains a token specific to the suggestion, no account needed). An optional note,
seen only by the publisher, can come with it. Each report notifies the publisher by email
(without the note) and joins the « Suggestions signalées » administration queue, with the deck,
the issue link and the account's number of suggestions.

1. **Read**: open the issue and the note. An ill-intentioned or off-topic fix is judged on the
   issue; what else the account has sent shows in its number of suggestions.
2. **« Ignorer »**: the report is closed, the account can keep suggesting.
3. **« Bloquer » the account**: with a reason, the account can no longer suggest fixes (it sees
   « Vous ne pouvez plus suggérer de corrections »). All open reports on its suggestions are
   handled at once. A deleted account can no longer be blocked: there is nothing left to
   block.
4. **The issue** stays on GitHub: closing or deleting it is up to the deck's author, who owns
   it. Engrami no longer changes it.

**Retention** (daily task `decks-suggestions-purge`): the link between a suggestion and the
account is erased after 90 days, or when the account is deleted; the row (without the suggested
text, never kept) is deleted after one year, together with the report and its note, which are
columns of it (handled or not); an account's block (reason and date) is deleted with the account.
