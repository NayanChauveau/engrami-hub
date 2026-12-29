# Suggest a fix — design

Status: draft, 2026-12-28, after a builder check (its four questions settled as calls below). Decided with the owner on 2026-12-28 through the orchestrator session,
which relayed his answers word for word. Lines marked **(my call)** were filled in by Claude and are
open to correction.

## Intent

A learner who meets a wrong card while reviewing in Anki should be able to tell the author, with the
exact fix, without a GitHub account. The author should receive it where they already work: an
**issue in the deck's GitHub repository**. It continues the line of the reviews design ("errors in
the cards go to the deck's GitHub repository"), but no longer asks the learner to have a GitHub
account and to describe the card by hand.

Success: an author who opted in receives clear, well-located corrections they can apply in a minute.
A learner sends one in under a minute from the deck's page.

## Decisions (owner, 2026-12-28)

1. **Starts from the deck's public page on the hub**, not from the add-on (desktop only). The future
   Engrami app may send learners here later: nothing closes that door (see "Direct address").
2. **The author receives a GitHub issue**: no pull request, no queue in the hub.
3. **Spam protection, option A**: a signed-in engrami.app account (Google or e-mail link, existing
   `accounts` module) is required to suggest; a limit per account; the author's installation of the
   GitHub App is both the proof that they control the repository and their consent to receive
   suggestions; no review before the issue is created; the author can report abuse.
4. **Finding the card, option B**: « Suggérer une correction » opens a search over every note of the
   edition; the learner picks a note, then a field, then edits its text. The issue names the note by
   its `guid`. The suggestion page has a direct address per note.
5. **The learner in the issue, option A**: anonymous by default (« Suggestion d'un apprenant sur
   engrami.app »), with an optional « Nom à afficher dans l'issue » the learner types. Never the
   e-mail address or the account id.
6. **Decks without the App, option A**: the button appears only on decks linked to a repository.
   The author space invites the author of each unlinked deck: « Recevez les corrections des
   apprenants en issues GitHub », with the install button. No e-mail fallback, no hub queue.
7. **Linking a deck to its repository, option A**: from the author space, « Recevoir les
   corrections » opens the App's installation on GitHub; the author picks the repository; GitHub
   sends them back to the hub, which checks with GitHub that this user can access that installation,
   then records "this deck → this repository". Explicit per deck; undone in one click or by
   uninstalling the App.

8. **Visible text** (on reading this spec): the learner edits the field's visible text, not its
   HTML. The issue keeps, for the author, the stored value (HTML included), the proposed visible
   text and the difference. The other calls of the first draft are approved as they stand.

## Goals

- An author links each deck to one GitHub repository through the Engrami GitHub App, and can unlink.
- On the public page of a published, linked deck, a signed-in learner finds any note of the edition
  shown, proposes a new value for one field, and the hub opens an issue in the linked repository.
- The author can report an abusive suggestion; the editor can then block that account from
  suggesting.

## Non-goals

- Pull requests, a queue or a reply thread in the hub, telling the learner what became of the issue.
- Suggestions from the add-on or the future app (only the direct address is prepared).
- Repositories outside GitHub, decks published with the CLI without a GitHub repository.
- Several fields, tags, media or notetypes in one suggestion: one field of one note per suggestion
  **(my call)**.
- Mapping a `guid` back to a source card file in the CLI (`engrami find <guid>`): a later, separate
  change to the `engrami` package.

## Anti-goals (a failure even if it works)

- The hub creating issues in a repository whose owner did not install the App and link it to that
  deck (for example through an unverified `homepage`).
- Personal data of the learner published on GitHub without them typing it.
- Learner text in an issue that pings people (`@mentions`), loads remote images or renders links
  the author did not expect.
- Any loosening of the card preview's sandbox or CSP.

## Constraints

- Code lives in `src/modules/decks/**`, `src/site/**`, `site.config.json` and the site's tests; the
  kit's files stay as the kit ships them (no field added to the kit's `customers`).
- The kit's `Button`, `theme.css` tokens, 44 px controls; the hard-coded value counter stays green.
- No external deck named anywhere (code, tests, docs).
- Production configuration only through the repository and CI; the GitHub App itself and its
  secrets are created by the owner (see "Owner's steps").
- The GitHub API is behind a port: every test runs against a fake; no test calls GitHub.

## Approaches considered

**Spam protection.** A: account required (picked). B: no account, the deck reports' limits (5 per
hour per visitor, 60 per hour in all) and a honeypot field: no friction, but up to 60 issues an hour
reach real repositories from nobody known. C: the editor reviews each suggestion first: strongest,
but a queue for the owner and a delay for the author.

**Finding the card.** A: a button on the 5 preview notes only: most notes unreachable. B: search
over every note (picked). C: a free form where the learner pastes the card: ambiguous, the author
hunts for the card.

**Linking deck and repository.** A: explicit link from the author space through the App's
installation, checked with the user's GitHub authorization (picked). B: automatic, by the deck's
`homepage` matching a repository where the App is installed: a third party's deck declaring your
repository would send you its suggestions. C: the publish Action proves its repository with a GitHub
Actions OIDC token: leaves the CLI out, changes the publish contract, and the App is still needed to
create issues.

## Design

### The GitHub App

One App, « Engrami » (slug in `site.config.json`), owned by the owner's account **(my call: public,
so that any author can install it)**:

- Repository permissions: **Issues: read and write**; Metadata: read (mandatory). Nothing else.
- « Request user authorization (OAuth) during installation »: on. Callback URL:
  `https://engrami.app/api/decks/github/callback`. No webhook **(my call: fewer secrets, no public
  endpoint to protect; a removed installation is noticed when it is used, see below)**.
- The hub signs a JWT with the App's private key, exchanges it for an installation token scoped to
  the one repository and to `issues: write`, and uses it for that one call. Tokens are never stored.

Secrets (deploy secrets read only by the decks module, declared in the module's `secrets` and in
`site.config.json`): `DECKS_GITHUB_APP_ID`, `DECKS_GITHUB_APP_CLIENT_ID`,
`DECKS_GITHUB_APP_CLIENT_SECRET`, `DECKS_GITHUB_APP_PRIVATE_KEY`, in
`deploy.productionOnlySecrets` of `site.config.json` (and the `.github/workflows/*.yml` regenerated
from it by the kit's script, as for any secret). Without them the feature is off (no button
anywhere, no invitation): **preprod never has it**, so it can never open issues in real authors'
repositories from test data, and local runs work unchanged **(my call)**.

### Linking a deck (author space)

On the author's deck page (`/{locale}/compte/decks/<deck-id>`), a « Corrections des apprenants »
section:

- **Unlinked**: « Recevez les corrections des apprenants en issues GitHub » and a « Recevoir les
  corrections » button. The author list shows a short mark on unlinked decks.
- The button creates a `state` (random, stored with the customer, the deck and an expiry of
  10 minutes, single use) and redirects to `https://github.com/apps/<slug>/installations/new?state=…`.
  The author installs the App on the repository (or adds the repository to an existing installation).
- **Callback** (`/api/decks/github/callback?code&installation_id&state`): the hub checks the state
  (same signed-in customer, not expired, unused), exchanges `code` for a user token, lists
  `GET /user/installations` and requires `installation_id` among them, then lists the repositories
  of that installation the user can access, keeping only those where the user has **admin**
  permission (`permissions.admin` of each listed repository): a read or write collaborator of a
  repository whose owner installed the App cannot point their own deck at it **(my call)**. One repository: linked. Several: a page lists them and
  the author picks one. The user token is dropped at once; nothing from the user's GitHub account is
  kept except the link.
- An author who already installed the App elsewhere (GitHub then shows the configure page and may
  not redirect) also gets « J'ai déjà installé l'App », which runs only the OAuth step
  (`/login/oauth/authorize`) and then the same checks and picker **(my call; the builder confirms
  GitHub's redirect behaviour)**.
- **Linked**: the repository (`owner/name`, a link to its issues) and « Ne plus recevoir les
  corrections » (deletes the link). One repository per deck; several decks may use the same
  repository.

The link (`deck_github_links`): deck (unique), installation id, repository id, `owner/name` as last
seen, linked at, linked by (customer), and a `broken` reason (null, `uninstalled`,
`issues_disabled`). When creating an issue finds the installation gone or the repository out of it,
the link is marked `uninstalled`; when GitHub answers that issues are disabled, `issues_disabled`. A
broken link hides the button and shows the reason in the author space with « Relier à nouveau ». The
repository name is refreshed from each successful call (repositories get renamed).

### The learner's flow

On the public page of a **published** deck with a **working link**, under the preview carousel, a
« Suggérer une correction » link to the suggestion page of the edition shown **(my call: placement)**.
The existing « Issues » link (from `homepage`) stays as it is.

**Suggestion page**: `/{locale}/d/<handle>/<deck-id>/corriger?edition=<code>[&note=<guid>]`
**(my call: path)**. Signed-out visitors go to sign-in first and come back to the same address
(the site's return path). Hidden, unpublished or unlinked deck: the deck's "not found" or a short
« Ce deck ne reçoit pas de corrections » page.

1. **Find the note**: a search field, answered from a **search index built at publish time**, never
   by parsing `deck.json` on a page request (a `deck.json` may weigh up to 24 MiB, and publishing
   already serialises the large ones) **(my call)**. Per edition, the index holds the notes of its
   latest version only: edition, guid, notetype id and the text of each field (HTML stripped, case
   and accents folded), in a Postgres table with a trigram or full-text index, replaced when a new
   version is recorded. Existing versions are indexed once by a queued task, as the catalogue index
   was. A search returns at most 20 notes, labelled with the text of the note's first field (the
   order of its notetype's `fields`). Server-side only: the browser never downloads the whole deck.
2. **Pick the note**: the note shown with the existing preview renderer (front and back, same
   sandboxed iframe and CSP, unchanged), its fields listed by name.
3. **Pick the field and edit**: a textarea filled with the field's **visible text** (owner,
   2026-12-28: « Texte visible »; see "Visible text" below), never its HTML; « Pourquoi ? »
   (optional, 1,000 characters); « Nom à afficher dans l'issue » (optional, 60 characters). Send is
   refused when the text is unchanged or empty. Limit: 10,000 characters of text **(my call)**. A
   field too rich to edit as text shows read-only, rendered, with « Décrivez la correction » (a
   required textarea, 2,000 characters) in place of the editor.
4. **Send**: success shows « Merci ! L'auteur a reçu votre correction » and a link to the issue.
   Failure keeps everything typed; the message says why (limit reached, deck no longer receives
   corrections, GitHub unreachable: try again later).

### Visible text

A pure, tested module (`domain/visible-text.ts`) turns a field's HTML into the text the learner
edits, and the edited text back into HTML when it safely can **(all my calls, owner's frame)**.

**HTML → text.** The field is parsed (a server-side HTML parser, never the browser's DOM):

- `<br>`, and the boundaries of `<div>` and `<p>`, become line breaks (runs collapsed to one blank
  line at most); entities are decoded (`&nbsp;` → space, `&amp;` → `&`…).
- Inline formatting (`b`, `strong`, `i`, `em`, `u`, `s`, `sup`, `sub`, `span`, `font`, `a`) is
  dropped from the text, its content kept.
- Media stay visible as **tokens the learner can keep or delete but not invent**: `<img src="x.png">`
  → `[image: x.png]`; Anki's `[sound:x.mp3]` is already text and stays as is.
- Cloze markup (`{{c1::answer::hint}}`) and MathJax (`\(…\)`, `\[…\]`) are text and stay as typed.
- Anything else (lists, tables, `ruby`, headings, `pre`/`code`, `script`/`style`, comments, any
  other element, or more than 10,000 characters of text) makes the field **rich**: no editor, the
  "describe the fix" path above.

**Text → HTML.** The hub proposes HTML only when it can do so without guessing:

- **Plain field** (no inline formatting, only text, line breaks, entities and media): the new text
  is escaped, line breaks become `<br>`, tokens become the original `<img>` tags they stood for.
  A token not present in the original is refused at send (« Les images ne peuvent pas être
  ajoutées ici »).
- **Formatted field** (inline formatting present): the change between the two texts is computed as
  a character diff; when every changed run falls inside one text node of the original, the edit is
  applied in those text nodes and the rest of the HTML is kept byte for byte. Otherwise no HTML is
  proposed: the issue says to apply it by hand, and gives the stored value, both texts and the diff.
- Line breaks of the original are kept as they were written (`<br>` or `<div>`); an added line in a
  `<div>`-built field gets a `<br>` and, being a structural change, no automatic HTML if it does not
  fit a single text node.

The proposed HTML is never rendered anywhere on the hub: it is shown in the issue inside a code block.

**Direct address**: `?edition=<code>&note=<guid>` skips the search and opens step 2. A note is
identified by its edition **and** its guid everywhere (the address, the issue, `card_suggestions`):
a guid is unique within an edition only **(my call)**. A cloze note is one note, whatever its number
of cards. This is what the add-on or the
future app can link to later. An unknown guid falls back to the search with a short notice.

### The issue

Created by the App's bot. Every piece of learner text goes inside fenced code blocks, whose fence is
longer than any run of backticks in the text, so that nothing renders, links or pings **(my call)**.

- **Title**: `Correction suggérée · <field> · <first 50 characters of the note's first field, as
  text>`; English for an English site locale **(my call: the language of the page the learner used)**.
- **Body**:
  - who: « Suggestion d'un apprenant sur engrami.app » or « Suggestion de <name>, apprenant sur
    engrami.app » (the name in inline code);
  - the deck: its name, a link to its public page, the edition code, the version the learner saw;
  - the note: `guid`, notetype name, field name;
  - « Valeur stockée » (the field's HTML as stored, for the author), « Texte actuel » and « Texte
    proposé » (visible text), then a `diff` block of the two texts;
  - « HTML proposé » when the hub could rebuild it (see "Visible text"), else the line « À reporter
    à la main : la mise en forme de ce champ ne permet pas de proposer le HTML »;
  - for a rich field: « Valeur stockée » and the learner's « Correction décrite » instead;
  - « Pourquoi » block when given;
  - footer: « Signaler un abus » linking to the hub (see below), and one line on what engrami.app is.
- **Label**: `engrami-suggestion`, created on first use **(my call)**; a failure to label never
  fails the issue.

### Limits and abuse

- Per account: 5 suggestions per hour and 20 per day; per deck: 30 per day from all accounts
  **(my call)**. Counted from the stored suggestions, so they hold across deploys; a global
  in-memory limit of 120 per hour as a backstop.
- Stored per suggestion (`card_suggestions`): deck, edition, version, guid, field, customer, created
  at, issue number and URL, abuse report token hash. **No learner text is kept** once the issue
  exists: the issue is the record **(my call)**. The customer link is erased after 90 days; rows
  after 1 year; a deleted account's rows lose their customer at once.
- **« Signaler un abus »**: the issue's footer links to `/{locale}/suggestions/signaler/<id>?t=<token>`
  (a random token per suggestion, only its hash stored). No account needed: the link itself is the
  proof that one has read the issue. The page asks for an optional note and adds the suggestion to an
  admin panel « Suggestions signalées », next to « Decks signalés », with the deck, the issue link
  and the account's suggestion count. The editor dismisses it or **blocks the account from
  suggesting** (`suggestion_blocks`: customer, reason, at). A blocked account sees « Vous ne pouvez
  plus suggérer de corrections » and sends nothing. The editor gets the same kind of e-mail as for a
  deck report.

### Where the code goes

- `domain/card-suggestion.ts`: input validation, the issue's title and body (pure, tested on its own).
- `application/card-suggestions.ts`: search, send, report, block, purge; ports `GitHubIssues`
  (`createIssue`: the label is set at creation, with one retry without it when GitHub refuses the
  label) and `GitHubLinking` (state, callback checks), the stores, limits and
  clock. The send use case takes an authenticated customer, not a request, so a future API endpoint
  for the app can call it.
- `adapters/github/*`: the App's JWT, installation tokens, the OAuth exchange, `fetch` with timeouts.
- `adapters/payload/*`: `DeckGithubLinks`, `CardSuggestions`, `SuggestionBlocks`, `LinkStates`
  collections and stores, the note search table (outside Payload's schema, like the catalogue
  index), its fill at publish and its backfill task; a migration.
- `ui/*`: the author space section, the repository picker, the suggestion page, the report page;
  `admin/*`: « Suggestions signalées ».
- `messages.ts` / `catalogue-messages.ts`: French and English texts.

### Tests

Unit: issue rendering (fences, mentions, length), validation, limits, state checks, search
normalisation. Integration (Payload + Postgres): linking callback with a fake GitHub, send, broken
link, report and block, purge, account deletion. End-to-end (Playwright): an author links a deck
(fake GitHub), a learner finds a note and sends a fix, the button is absent on an unlinked deck. The
fake GitHub is an in-process implementation of the ports, switched on by the test environment.

## Owner's steps (by hand, once)

1. On GitHub, Settings → Developer settings → GitHub Apps → New GitHub App: name « Engrami »,
   homepage `https://engrami.app`, callback URL `https://engrami.app/api/decks/github/callback`,
   « Request user authorization (OAuth) during installation » on, webhook off, repository
   permissions Issues: read and write (Metadata read is automatic), « Any account » can install.
2. Note the App ID, the Client ID and the slug; generate a client secret and a private key (.pem).
3. In `NayanChauveau/engrami-hub` → Settings → Secrets and variables → Actions, add
   `DECKS_GITHUB_APP_ID`, `DECKS_GITHUB_APP_CLIENT_ID`, `DECKS_GITHUB_APP_CLIENT_SECRET` and
   `DECKS_GITHUB_APP_PRIVATE_KEY`. The deploy refuses a secret with a line break, so the private
   key goes in as the .pem in base64, on one line:
   `base64 -i <fichier>.pem | tr -d '\n' | gh secret set DECKS_GITHUB_APP_PRIVATE_KEY -R NayanChauveau/engrami-hub`.
4. Tell the session the slug; it goes in `site.config.json`.

## Left to the builder

The exact GitHub redirect behaviour for an existing installation; the search's ranking; the cache
size; the layout of the suggestion page within the design system; the migration's name; the exact
French and English wording beyond the strings quoted above.
