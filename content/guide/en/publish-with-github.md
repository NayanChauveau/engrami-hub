# Publish with GitHub

This guide takes you from nothing to a deck online, without knowing how to code. Allow half an hour for a first deck online, installing the tools included; the rest is the time it takes to write your notes. You need an email address, a web browser and a computer where you can install a few free tools.

## 1. GitHub in a nutshell

[GitHub](https://github.com) is a free website that hosts projects as folders of files, called **repositories**. For a deck, it brings three things:

- it **keeps the history** of every change (who changed what, and when);
- it lets other people **suggest fixes**;
- it can **run automatic tasks** on every change, in a tab called **Actions**. This is what checks your deck and sends it to this site.

A few words you will come across on GitHub:

| Word | What it is |
| --- | --- |
| Repository | The online folder that holds your deck. |
| Commit | A saved change, with a short message describing it. |
| Clone | A copy of the repository on your computer. |
| Push | Sending your commits from your computer to GitHub. |
| `main` | The main version of the repository. Every commit pushed to `main` publishes a new version of the deck. |
| Workflow | The list of automatic tasks run on every commit. |

## 2. Create a GitHub account

1. Open [github.com/signup](https://github.com/signup).
2. Enter your email address, a password and a username, then follow the steps (GitHub emails you a code to confirm your address).
3. Pick the free plan (*Free*) if asked: it is more than enough.

## 3. Create your deck from the template

Rather than starting from a blank page, you copy a template that already has everything you need: the file layout, example notes and the automatic check.

1. Open the template: [github.com/NayanChauveau/engrami-template](https://github.com/NayanChauveau/engrami-template).
2. Click the green **Use this template** button, then **Create a new repository**.
3. Name your repository, for example `capitals-deck`. Leave it **Public**: anyone will be able to read your deck and suggest fixes.
4. Click **Create repository**.

<!-- capture: the green "Use this template" button on the template's page, menu open on "Create a new repository" -->

You now have your own repository, with these folders and files:

| Item | Purpose |
| --- | --- |
| `engrami.yaml` | The deck’s identity card: id, name, description, icon, editions. |
| `cards/` | Your notes, in one or more files. |
| `media/` | The images and sounds your notes use. |
| Everything else | The tools that build and check the deck. You don’t need to touch them. |

## 4. Edit the deck on your computer

The deck is a folder of text files. The simplest way to work on it is to copy the repository to your computer (a **clone**), edit the files there, then send your changes back to GitHub (a **push**).

### Install the tools, once

- [Git](https://git-scm.com/downloads), which copies the repository and records your changes;
- [GitHub CLI](https://cli.github.com), to sign in to GitHub from your computer: run `gh auth login` once and follow the steps;
- [uv](https://docs.astral.sh/uv/), which runs the template’s checks and installs the rest on first use.

### Copy the repository

In a terminal, with your username and your repository’s name:

```sh
git clone https://github.com/your-username/capitals-deck.git
cd capitals-deck
```

You now have the deck’s folder on your computer. Then pick one of two ways to edit it.

### With an AI coding agent

A coding agent, such as Claude Code or any agent that works in a Git repository, edits the files for you, runs the template’s checks and commits. Start it in the deck’s folder and say what you want, for example “In engrami.yaml, name the deck European capitals” or “Add ten notes on the capitals of Northern Europe”. The template’s `AGENTS.md` file gives it the file layout, the rules and the commands. Read its changes before they are pushed: you remain the author.

How to work this way, with example prompts: [Writing a deck with AI](/en/guide/writing-a-deck-with-ai).

### By hand, in an editor

Open the folder in a code editor, such as [VS Code](https://code.visualstudio.com) (free): it colours YAML files and shows line numbers. Edit the files, save them, then in the terminal:

```sh
uv run compile --validate-only
git add .
git commit -m "Deck name"
git push
```

- `uv run compile --validate-only` checks the files without writing anything. An error comes with its file and line (`cards/europe.yaml:12: …`): fix it and run the command again.
- `git commit` records your changes with a short message, and `git push` sends them to `main` on GitHub.

VS Code can also commit and push from its **Source Control** panel.

<!-- capture: the deck's folder open in VS Code, with the terminal showing uv run compile --validate-only -->

Every push to `main` runs the workflow, which checks the deck (you will see it in step 9). Until the deck is linked to this site, it publishes nothing: the **publish** job ends with a warning (*Nothing published*) that gives the address to link it, without a red cross. You can experiment as much as you like.

> **Note**
> For a one-word fix, GitHub’s website is enough: open the file in your repository, click the pencil icon (**Edit this file**), fix it, then click **Commit changes**.

### YAML files

The deck’s files are written in **YAML**, a text format designed to be read by humans. The rules to know:

- each line looks like `key: value`;
- **spaces at the start of a line matter**: they show what belongs under what. Use spaces, never tabs, and keep the same indentation for items at the same level;
- a line starting with `- ` is an item in a list;
- a line starting with `#` is a comment, and is ignored;
- if a text contains `:` or starts with a special character, put it in quotes: `"Question: why?"`.

## 5. Give the deck its identity

Open `engrami.yaml` and edit it as in step 4:

```yaml
id: european-capitals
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

- `id` is the deck’s id: lowercase letters, digits and dashes. You will also give it to this site in step 7.
- `editions` lists the languages you publish. Only one language? Write `editions: [en]`, and a plain name: `name: European capitals`.
- `icon` is optional: a single emoji, shown next to the deck in the catalogue.

> **Warning**
> Choose the `id` and the `editions` codes carefully: once the deck is published, they must never change. Changing them would make every learner lose their progress. The name, description and icon can change at any time.

## 6. Write your notes

Open `cards/hello.yaml` to see examples. The template calls notes `cards`: each note is a block that starts with `- id:`.

```yaml
cards:
  - id: capital-france
    type: basic
    fr:
      front: Quelle est la capitale de la France ?
      back: Paris
    en:
      front: What is the capital of France?
      back: Paris
```

- `id` identifies the note, and must be unique across the whole deck. **Never change it once published.**
- `type` sets the kind of note: `basic` (question and answer), `reversed` (both ways), `cloze` (fill in the blanks) or `mcq` (multiple choice). Examples in [The format in detail](/en/guide/format).
- An `fr:` block and an `en:` block give the text of each edition. A note without a block for an edition is left out of it.

To get started, replace the `hello-…` example notes with your own. You can spread your notes over several files in the `cards/` folder, by topic: create for example `cards/europe.yaml`.

For an image: copy the file into the `media/` folder, then write `![Description of the image](media/map-of-france.png)` in the note’s text.

## 7. Create the deck on this site

1. **Sign in** with the **Sign in** button at the top of the page: enter your email address and open the link you receive. There is no password; the link works once and expires after 15 minutes.
2. **Choose your handle** in the **Author space**. It appears in the address of all your decks and **cannot be changed afterwards**: 3 to 30 characters, lowercase letters, digits and dashes.
3. Click **+ New deck** and enter the deck’s id: exactly the value of `id` in your `engrami.yaml`. Also choose 1 to 5 **tags** (words that describe the deck, such as “anatomy” or “JLPT N5”, separated by a comma or Enter): they help people find it in the catalogue. Confirm with **Create the deck**.

No token is shown, and none is needed: a deck published from its GitHub repository needs no secret.

You can edit the tags later in the author space. People who follow your deck can also propose tags: you accept or dismiss them from the deck’s page (a tag proposed by 3 people shows up by itself, and you can always remove it).

> **Note**
> Publishing from somewhere other than GitHub Actions (your computer, another CI service)? That needs a token: create it on the deck’s page, under **Publish outside GitHub**, with **Create a token**. See [Publish without GitHub](/en/guide/publish-without-github).

## 8. Link the repository to this site

There is nothing to copy, no secret and no setting: Engrami recognises your repository’s workflow through GitHub, and the template already publishes to this site. All that is left is to link the deck to its repository.

In your author space, open the deck’s page. In the **GitHub repository** section, click **Link the GitHub repository** and follow the steps: install the Engrami App on the repository (or click **I have already installed the App**), authorize it, then pick the repository. You must be an **administrator** of the repository.

<!-- capture: the "GitHub repository" section of the deck's page with the "Link the GitHub repository" button -->

Once linked, **Publishing from GitHub** is on, for the repository’s default branch and the `deck.yml` workflow file; you can change both in the same section.

Each version published this way is **verified**: the deck’s page shows **Verified source**, with the commit. Only a linked repository is shown as the deck’s source.

### A repository created from an older template

The template publishes in a job of its own, `publish`, the only one allowed to ask GitHub for its identity (the `id-token: write` permission). An older repository publishes from its `build` job with the `ENGRAMI_TOKEN` secret: it goes on publishing that way, unverified. To publish verified, replace the publish step of `.github/workflows/deck.yml` with this job, after the `build` job (the deck’s page gives it, ready to copy, in the **GitHub repository** section):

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

The `build` job must end by saving the compiled deck with `actions/upload-artifact@v4` (name `deck`, path `dist/`), as the template does. Keep `id-token: write` out of the `build` job. Once the deck publishes verified, revoke its token on the deck’s page and delete the `ENGRAMI_TOKEN` secret.

## 9. Publish and follow the publication

Linking the repository doesn’t start anything: the workflow needs to run again. Open your repository’s **Actions** tab, click the latest run of the **Deck** workflow, then **Re-run all jobs** (top right). The deck’s page, in your author space, leads there with **Open the repository’s Actions**. After that, every push to `main` publishes by itself.

In the **Actions** tab, every push (or re-run) shows as a run of the **Deck** workflow:

- a yellow dot: running;
- a green tick: all went well;
- a red cross: a step failed (see step 10).

<!-- capture: the Actions tab with a successful run (green tick) and a failed run (red cross) -->

Click a run to see its jobs: **build** runs the tests, builds the deck (*Compile the deck*) and checks it; **publish** then sends it to this site, once per edition. Click a job to see its steps one by one.

After the first publication:

- the deck is **awaiting approval**: an administrator will review it before it appears in the catalogue;
- you can already **test** it: the deck’s page, in your author space, shows the address of each edition with a button to copy it. Paste it into Anki, under **Tools › Engrami › Add**.

From then on, every push to `main` publishes a new version, which reaches learners. Re-running a run that already succeeded creates no duplicate: the site answers that this version is already published.

## 10. Fix a check error

A red cross is nothing serious: nothing was published, and the previous version stays online. To find the cause:

1. open the failed run in the **Actions** tab, then the job marked with a red cross (**build** or **publish**);
2. expand the step marked with a red cross and read its last lines: the message says what is wrong, and often where.

An error in your files looks like this, with the file and the line number:

```text
cards/europe.yaml:12: ...
```

Open that file, go to the line shown (your editor shows line numbers on the left), fix it, check it with `uv run compile --validate-only`, then commit and push: a new run starts. The same command, run before every push, catches most of these errors on your computer.

The most common causes:

| What you see | What to do |
| --- | --- |
| A YAML error near a line | Check the spaces at the start of the lines, and put texts containing `:` in quotes. |
| An id that is refused | Only lowercase letters, digits and single dashes, with no spaces or accents. |
| A duplicate id | Every note needs a different `id` across the whole deck. |
| A file not found in `media/` | Check the exact spelling of the name, capitals and extension included. |
| A multiple-choice note refused | An `mcq` note has at least two choices, exactly one of them with `correct: true`. |
| `Nothing published: This repository is not linked to Engrami yet` (a warning, no red cross) | The repository is not linked yet: link it (step 8), then re-run with **Re-run all jobs**. |
| `Invalid GitHub OIDC token` (401) | Engrami refused the exchange of the workflow’s GitHub identity for a publish token: check that the publish step of `.github/workflows/deck.yml` gives no other address in `hub-url` (without `hub-url`, it publishes to this site), then re-run with **Re-run jobs**. |
| `This repository is not linked to the deck…` | The repository was linked before but is no longer linked to this deck: link it again (step 8), turn **Publishing from GitHub** back on in the deck’s **GitHub repository** section, or check that the `id` in `engrami.yaml` is the deck’s. |
| `No credentials to publish` | The publish job lacks the `id-token: write` permission: give it as in step 8, or link the repository first. |
| `Invalid or revoked publish token` | Only with an `ENGRAMI_TOKEN` secret: the token was regenerated or revoked. Publish from the linked repository and delete the secret, or copy a new token into it. |
| `deck.id … does not match the deck of this token` | The `id` in `engrami.yaml` differs from the id of the deck created on this site: they must be the same. |
| `This deck awaits approval and already has 3 versions` | A deck awaiting approval receives at most 3 versions: wait for the review, then publish again. |
| `Too many publish requests` | Wait a few minutes, then re-run with **Re-run jobs**. |

An error in the **publish** job comes from this site; the table of possible answers is in [Publish without GitHub](/en/guide/publish-without-github#engrami-s-answers).

> **Note**
> Changing the structure of a note type that is already published (removing, renaming or reordering its fields) is refused, to protect learners’ progress. This only concerns people who change the compiler’s note types (`compiler/notetypes.py`): writing your notes or changing their `type` does not touch that structure. See [The format in detail](/en/guide/format#what-breaks-compatibility).

## 11. Add the badge to your README

The **Follow on Engrami** badge goes at the top of your repository’s `README.md` file: it leads to the deck’s page on this site, where anyone can follow it in Anki, and shows the number of followers once the deck is approved.

1. In your author space, open the deck’s page: the **README badge** section gives the snippet ready to copy, with the **Copy the snippet** button.
2. Open `README.md` in your repository and edit it as in step 4: paste the snippet on the first line under the title, then commit and push.

The snippet looks like this, with your handle and the deck’s id:

```markdown
[![Follow on Engrami](https://engrami.app/badge/your-handle/european-capitals.svg)](https://engrami.app/en/d/your-handle/european-capitals)
```

While the deck awaits approval, or if it is hidden, the badge stays neutral and shows no number. GitHub caches the image: the number of followers updates within about an hour.
