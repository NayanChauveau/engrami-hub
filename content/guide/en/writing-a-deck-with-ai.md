# Writing a deck with AI

An Engrami deck is a repository of text files: an AI can write, fix and translate it the way code is developed, through proposals you review before they are published. Learners get clean notes in Anki, with no AI add-on, no API key and no cost per review.

## Why work on the source

- **The deck stays in its source.** Notes are written in the repository's files (`cards/*.yaml`); Anki only receives the result. So the AI works on the source, once for everyone, not in each learner's Anki.
- **Every change is reviewed.** The AI puts its changes in a *pull request*: you see exactly which lines were added or changed, then you accept, fix or decline.
- **Every change is checked.** The template's tests and the `engrami check` verification run on every pull request, before anything is published.
- **Learners have nothing more to install.** No AI add-on, no API key, no bill per review: only the author uses AI, while writing. It costs less, and it is how work on code is already done.

The choice behind this way of working is explained in [Our philosophy](/en/guide/our-philosophy).

## What you need

- **A deck repository made from the template** [engrami-template](https://github.com/NayanChauveau/engrami-template) and connected to this site: that is what [Publish with GitHub](/en/guide/publish-with-github) is about. The template holds an `AGENTS.md` file, the brief agents read: the file layout, the four note types, the rules never to break and the commands to run.
- **A coding agent**, that is an AI that reads and edits the files of a folder and runs commands in it: for example Claude Code, with a Claude subscription. Any agent that can work in a Git repository will do.
- **The repository on your computer**, copied with `git clone`, and [uv](https://docs.astral.sh/uv/), which installs the rest on first use.

The agent runs these commands from the repository's root:

```sh
uv run compile --validate-only
uv run compile
uv run engrami check dist
uv run pytest
```

- `uv run compile --validate-only` checks the YAML files without writing anything: run it after every change. An error comes with its file and line (`cards/europe.yaml:12: …`).
- `uv run compile` builds the deck into `dist/<edition>/deck.json`, and `uv run engrami check dist` checks it against the `engrami/1` format, as CI does.
- `uv run pytest` runs the template's tests.

Publishing asks nothing of the agent: the template's **Deck** workflow tests, compiles and checks the deck on every pull request, then publishes each edition to Engrami on every commit to `main`, so on every merged pull request.

## The workflow

1. **Ask the agent for a change**, in the repository's folder: add notes on a topic, fix reported mistakes, translate an edition, add images.
2. **The agent edits the source files**: `cards/*.yaml` for notes, `media/` for images, `engrami.yaml` for a new edition. It runs `uv run compile --validate-only` and fixes things until everything passes.
3. **It opens a pull request** on GitHub, from a branch of its own. The Deck workflow checks it: a green check mark shows on the pull request when everything passes.
4. **You review the diff**, in the pull request's **Files changed** tab: every note added or changed, line by line. Ask the agent for fixes, or make them yourself.
5. **You merge** with **Merge pull request**. The commit lands on `main` and the workflow publishes the new version.
6. **Learners get it** in Anki: new notes are added, fixed notes are updated and keep their reviews.

> **Note**
> Following `AGENTS.md`, the agent adds new notes with `status: draft`: they are not published. Once reviewed, switch them to `status: reviewed` (or ask the agent to) in the same pull request, before merging.

## Example prompts

Add notes on a topic:

```text
Read AGENTS.md and CONTENT_GUIDELINES.md. Add 20 notes on the rivers of Europe to cards/europe.yaml, in fr and en, with new ids that follow the ones in the file. Check every fact against a reliable source and cite your sources in the pull request's description. Run uv run compile --validate-only, fix the errors, then open a pull request.
```

Fix a file:

```text
Review cards/anatomy.yaml: factual errors, typos, ambiguous questions. Fix them without changing any id. Open a pull request that gives, for each note changed, its id, the old text, the new one and the reason.
```

Translate an edition:

```text
Add the es edition: add es to editions in engrami.yaml, then an es: block to every note that has an en: block, translated from English. Do not change any id and do not touch the fr: and en: blocks. Run uv run compile, then open a pull request.
```

## Good practices

- **Review every note.** AI makes mistakes: a date, a figure, a nuance, a question with two answers. You remain the author, and what you merge reaches every learner.
- **Keep the ids.** The deck's `id`, the edition codes and each note's `id` never change once published: they are what keeps learners' history. Check in the diff that no `- id:` line was changed or removed.
- **One topic per pull request.** Twenty notes on one topic take a few minutes to review; three hundred notes on ten topics never really get reviewed.

## Limits

- **A deck is not edited from Anki, by design.** The deck has one source, the repository: that is what guarantees every learner has the same version, reviewed and checked. A learner who spots a mistake reports it to the author, for example with the *Card problem* form in the repository's *issues*.
- **The checks cover the form, not the substance.** They check the YAML, the ids, the media and the multiple-choice notes; only your review makes an answer right.
- **The agent works on your computer**, in a copy of the repository: this workflow means installing Git, uv and the agent, as shown in [Publish with GitHub](/en/guide/publish-with-github#4-edit-the-deck-on-your-computer).
