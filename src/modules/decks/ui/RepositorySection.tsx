'use client'
import { useEffect, useId, useRef, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { Input } from '@ds/primitives/input'
import { Label } from '@ds/primitives/label'
import type { BrokenReason, PickableRepository, SettingsRefusal } from '../application/github-links'
import { deckMessages, failureText } from '../messages'
import { Section } from './components/Section'
import { CopyButton } from './CopyButton'
import { formatDate } from './format'
import type { GithubNotice } from './github-notice'
import { RepositoryPicker } from './RepositoryPicker'
import {
  failureOf,
  type ActionError,
  type GithubPickResult,
  type GithubSettingsResult,
  type GithubStartResult,
  type GithubUnlinkResult,
} from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`
const code = 'rounded-label bg-muted px-1 py-0.5 font-mono text-xs wrap-anywhere'
/** A native checkbox in a row as tall as the other controls (44 px), the whole row clickable. */
const toggleRow = 'min-h-11 cursor-pointer gap-3 leading-snug'
const toggleBox = 'size-5 min-w-0 shrink-0 cursor-pointer p-0 accent-primary'

/**
 * The publish job of the template (`engrami-template`, `.github/workflows/deck.yml`), without its
 * `ENGRAMI_TOKEN` env: a job of its own, the only one allowed to mint an OIDC token, that downloads
 * the built deck and runs the Action, which publishes to the public hub by default (no
 * `hub-url`, no variable). Its `if:` keeps it to pushes on the link's publish branch, so a pasted
 * job never runs on pull requests (the template's workflow also runs on them).
 */
export function publishJobSnippet(branch: string): string {
  return `  publish:
    needs: build
    if: github.event_name == 'push' && github.ref == 'refs/heads/${branch}'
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
          path: dist`
}

/** The runs of the link's publish workflow on GitHub, where « Re-run all jobs » starts a publish. */
export const workflowRunsURL = (link: Pick<GithubLinkView, 'owner' | 'name' | 'publishWorkflow'>) =>
  `https://github.com/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.name)}/actions/workflows/${encodeURIComponent(link.publishWorkflow)}`

/** What the author space shows of a deck's link and its settings. */
export interface GithubLinkView {
  owner: string
  name: string
  broken: BrokenReason | null
  publishing: boolean
  suggestions: boolean
  publishBranch: string
  publishWorkflow: string
  lastVerifiedPublishAt: Date | null
}

/** The settings the section changes: one toggle per call, or the branch and workflow file together. */
export interface RepositorySettings {
  publishing?: boolean
  suggestions?: boolean
  publishBranch?: string
  publishWorkflow?: string
}

export interface RepositoryLink {
  /** The deck's link, or null while it has none. */
  link: GithubLinkView | null
  /** What the address says about the round trip to GitHub. */
  notice: GithubNotice | null
  /** The repositories to pick from, with the state that holds them. */
  pick: { state: string; repositories: readonly PickableRepository[] } | null
  start: (deckId: string, method: 'install' | 'oauth', locale: Locale) => Promise<GithubStartResult>
  unlink: (deckId: string) => Promise<GithubUnlinkResult>
  updateSettings: (deckId: string, settings: RepositorySettings) => Promise<GithubSettingsResult>
  choose: (deckId: string, repositoryId: number, state: string) => Promise<GithubPickResult>
  /** Where to go (GitHub's address, or this page once linked); `window.location.assign` by default. */
  navigate?: ((url: string) => void) | undefined
  /** This deck's page in the author space, where a pick ends. */
  deckPath: string
}

const isSettingsRefusal = (error: ActionError | SettingsRefusal): error is SettingsRefusal =>
  error === 'invalid_branch' || error === 'invalid_workflow'

/**
 * « Dépôt GitHub » (spec 2026-12-28-trusted-publishing, « Author space »): the deck's link to its
 * GitHub repository. Unlinked: the invitation and « Relier le dépôt GitHub » (GitHub's installation
 * page), or « J'ai déjà installé l'App » (its authorization only). Linked: the repository;
 * « Publier depuis GitHub » on or off, with its branch and workflow file, and the last verified
 * publish or, until one, what the publish job needs; « Recevoir les suggestions des apprenants »;
 * « Délier », confirmed first. A broken link says why, and offers « Relier à nouveau ».
 */
export function RepositorySection({
  locale,
  deckId,
  github,
}: {
  locale: Locale
  deckId: string
  github: RepositoryLink
}) {
  const messages = deckMessages[locale]
  const t = messages.github
  const { link, notice, pick } = github
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [unlinked, setUnlinked] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const question = useRef<HTMLParagraphElement>(null)
  // What the server holds, as the author changes it (the action's refresh brings it back too).
  const [publishing, setPublishing] = useState(link?.publishing ?? false)
  const [suggestions, setSuggestions] = useState(link?.suggestions ?? false)
  const [branch, setBranch] = useState(link?.publishBranch ?? '')
  const [workflow, setWorkflow] = useState(link?.publishWorkflow ?? '')
  const [fieldError, setFieldError] = useState<SettingsRefusal | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (confirming) question.current?.focus()
  }, [confirming])

  const go = (url: string) => {
    if (github.navigate) github.navigate(url)
    else window.location.assign(url)
  }
  /** Runs one request, busy meanwhile; `refused` handles a refusal, a throw is told as a whole. */
  async function run<T extends { ok: boolean }>(
    request: () => Promise<T>,
    refused: (result: T) => void,
  ): Promise<T | null> {
    setBusy(true)
    setFailure(null)
    setSaved(false)
    try {
      const result = await request()
      if (!result.ok) refused(result)
      return result
    } catch {
      setFailure(messages.common.error)
      return null
    } finally {
      setBusy(false)
    }
  }
  const failed = (error: ActionError) => {
    setFailure(failureText(messages, failureOf(error)))
  }

  async function start(method: 'install' | 'oauth') {
    const result = await run(
      () => github.start(deckId, method, locale),
      (refused) => {
        if (!refused.ok) failed(refused.error)
      },
    )
    if (result?.ok) go(result.url)
  }
  async function unlink() {
    const result = await run(
      () => github.unlink(deckId),
      (refused) => {
        if (!refused.ok) failed(refused.error)
      },
    )
    setConfirming(false)
    if (result?.ok) setUnlinked(true)
  }
  /** Shown at once as the author set it; put back as it was if the server does not take it. */
  async function toggle(setting: 'publishing' | 'suggestions', next: boolean) {
    const set = setting === 'publishing' ? setPublishing : setSuggestions
    set(next)
    const result = await run(
      () => github.updateSettings(deckId, { [setting]: next }),
      (refused) => {
        if (!refused.ok) failed(isSettingsRefusal(refused.error) ? 'unexpected' : refused.error)
      },
    )
    if (!result?.ok) set(!next)
  }
  async function saveFields() {
    setFieldError(null)
    const result = await run(
      () => github.updateSettings(deckId, { publishBranch: branch, publishWorkflow: workflow }),
      (refused) => {
        if (refused.ok) return
        if (isSettingsRefusal(refused.error)) setFieldError(refused.error)
        else failed(refused.error)
      },
    )
    if (result?.ok) setSaved(true)
  }

  const repository = link ? `${link.owner}/${link.name}` : ''
  const startButtons = (label: string) => (
    <div className="flex flex-wrap gap-3">
      <Button
        size="lg"
        type="button"
        disabled={busy}
        onClick={() => {
          void start('install')
        }}
      >
        {busy ? messages.common.busy : label}
      </Button>
      {!link && (
        <Button
          size="lg"
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            void start('oauth')
          }}
        >
          {t.alreadyInstalled}
        </Button>
      )}
    </div>
  )

  return (
    <Section id="deck-github" title={t.title}>
      <div className="flex flex-col gap-4 text-sm">
        {notice && (
          <Notice tone={notice.startsWith('error-') ? 'error' : 'info'}>{t.notices[notice]}</Notice>
        )}
        {unlinked && <Notice>{t.unlinked}</Notice>}
        {pick && !link && (
          <RepositoryPicker
            locale={locale}
            deckId={deckId}
            state={pick.state}
            repositories={pick.repositories}
            pick={github.choose}
            onLinked={() => {
              go(github.deckPath)
            }}
          />
        )}
        {!link && !pick && (
          <>
            <p className="font-medium">{t.intro}</p>
            <p className="text-muted-foreground">{t.help}</p>
            {startButtons(t.start)}
          </>
        )}
        {link && !unlinked && (
          <>
            <p>
              {t.linkedTo}{' '}
              <a
                href={`https://github.com/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.name)}`}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t.repositoryOf(repository)}
                className={`${inlineLink} wrap-anywhere`}
                data-testid="github-repository"
              >
                {repository}
              </a>
            </p>
            {link.broken && <Notice tone="error">{t.broken[link.broken]}</Notice>}
            {link.broken && (
              <div className="flex flex-wrap gap-3">
                <Button
                  size="lg"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void start('install')
                  }}
                >
                  {t.relink}
                </Button>
              </div>
            )}

            <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
              <Label className={toggleRow}>
                <Input
                  type="checkbox"
                  role="switch"
                  className={toggleBox}
                  checked={publishing}
                  disabled={busy}
                  onChange={(event) => {
                    void toggle('publishing', event.currentTarget.checked)
                  }}
                />
                {t.publishing}
              </Label>
              {publishing && (
                <>
                  <form
                    className="flex flex-col gap-4"
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault()
                      void saveFields()
                    }}
                  >
                    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                      <TextField
                        id={`${id}-branch`}
                        label={t.branch}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        maxLength={255}
                        value={branch}
                        disabled={busy}
                        onChange={(event) => {
                          setBranch(event.currentTarget.value)
                        }}
                        {...(fieldError === 'invalid_branch'
                          ? { error: t.settingsErrors.invalid_branch }
                          : {})}
                      />
                      <TextField
                        id={`${id}-workflow`}
                        label={t.workflow}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        maxLength={100}
                        value={workflow}
                        disabled={busy}
                        onChange={(event) => {
                          setWorkflow(event.currentTarget.value)
                        }}
                        {...(fieldError === 'invalid_workflow'
                          ? { error: t.settingsErrors.invalid_workflow }
                          : {})}
                      />
                    </div>
                    <div>
                      <Button size="lg" type="submit" variant="outline" disabled={busy}>
                        {t.save}
                      </Button>
                    </div>
                  </form>
                  {saved && <Notice>{t.saved}</Notice>}
                  {link.lastVerifiedPublishAt ? (
                    <p className="text-muted-foreground">
                      {t.lastVerified(formatDate(locale, link.lastVerifiedPublishAt))}
                    </p>
                  ) : (
                    <div className="flex min-w-0 flex-col gap-3">
                      <p data-testid="github-no-verified-publish">
                        {t.noVerifiedBefore} <code className={code}>id-token: write</code>{' '}
                        {t.noVerifiedAfter}
                      </p>
                      <pre
                        aria-label={t.snippetLabel}
                        className={`max-w-full overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs ${focus}`}
                        // A scrollable block is reachable from the keyboard.
                        tabIndex={0}
                      >
                        <code data-testid="github-publish-snippet">
                          {publishJobSnippet(link.publishBranch)}
                        </code>
                      </pre>
                      <CopyButton
                        value={publishJobSnippet(link.publishBranch)}
                        label={messages.token.copy}
                        copied={messages.token.copied}
                        failed={messages.token.copyFailed}
                      />
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-4">
              <Label className={toggleRow}>
                <Input
                  type="checkbox"
                  className={toggleBox}
                  checked={suggestions}
                  disabled={busy}
                  aria-describedby={`${id}-suggestions-help`}
                  onChange={(event) => {
                    void toggle('suggestions', event.currentTarget.checked)
                  }}
                />
                {t.suggestions}
              </Label>
              <p id={`${id}-suggestions-help`} className="text-muted-foreground">
                {t.suggestionsHelp}
              </p>
            </div>

            <div className="flex flex-col gap-4 border-t border-border pt-4">
              {confirming ? (
                <>
                  <p ref={question} tabIndex={-1} className="font-semibold outline-none">
                    {t.unlinkQuestion}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Button
                      size="lg"
                      type="button"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => {
                        void unlink()
                      }}
                    >
                      {busy ? messages.common.busy : t.unlinkConfirm}
                    </Button>
                    <Button
                      size="lg"
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setConfirming(false)
                      }}
                    >
                      {t.cancel}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap gap-3">
                  <Button
                    size="lg"
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setConfirming(true)
                    }}
                  >
                    {t.unlink}
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </div>
    </Section>
  )
}
