'use client'
import { useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import type { BrokenReason, PickableRepository } from '../application/github-links'
import { deckMessages, failureText } from '../messages'
import { Section } from './components/Section'
import type { GithubNotice } from './github-notice'
import { RepositoryPicker } from './RepositoryPicker'
import {
  failureOf,
  type GithubPickResult,
  type GithubStartResult,
  type GithubUnlinkResult,
} from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`

/** What the author space shows of a deck's link. */
export interface GithubLinkView {
  owner: string
  name: string
  broken: BrokenReason | null
}

export interface SuggestionsLink {
  /** The deck's link, or null while it has none. */
  link: GithubLinkView | null
  /** What the address says about the round trip to GitHub. */
  notice: GithubNotice | null
  /** The repositories to pick from, with the state that holds them. */
  pick: { state: string; repositories: readonly PickableRepository[] } | null
  start: (deckId: string, method: 'install' | 'oauth', locale: Locale) => Promise<GithubStartResult>
  unlink: (deckId: string) => Promise<GithubUnlinkResult>
  choose: (deckId: string, repositoryId: number, state: string) => Promise<GithubPickResult>
  /** Where to go (GitHub's address, or this page once linked); `window.location.assign` by default. */
  navigate?: ((url: string) => void) | undefined
  /** This deck's page in the author space, where a pick ends. */
  deckPath: string
}

/**
 * « Corrections des apprenants »: the deck's link to the GitHub repository that receives learners'
 * corrections as issues. Unlinked: « Recevoir les corrections » (GitHub's installation page) and
 * « J'ai déjà installé l'App » (its authorization only). Linked: the repository, and « Ne plus
 * recevoir les corrections ». A broken link says why, and offers « Relier à nouveau ».
 */
export function SuggestionsLinkSection({
  locale,
  deckId,
  github,
}: {
  locale: Locale
  deckId: string
  github: SuggestionsLink
}) {
  const messages = deckMessages[locale]
  const t = messages.github
  const { link, notice, pick } = github
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [unlinked, setUnlinked] = useState(false)
  const go = (url: string) => {
    if (github.navigate) github.navigate(url)
    else window.location.assign(url)
  }

  async function start(method: 'install' | 'oauth') {
    setBusy(true)
    setFailure(null)
    try {
      const result = await github.start(deckId, method, locale)
      if (result.ok) go(result.url)
      else setFailure(failureText(messages, failureOf(result.error)))
    } catch {
      setFailure(messages.common.error)
    } finally {
      setBusy(false)
    }
  }
  async function unlink() {
    setBusy(true)
    setFailure(null)
    try {
      const result = await github.unlink(deckId)
      if (result.ok) setUnlinked(true)
      else setFailure(failureText(messages, failureOf(result.error)))
    } catch {
      setFailure(messages.common.error)
    } finally {
      setBusy(false)
    }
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
        {link && (
          <>
            <p>
              {t.linkedTo}{' '}
              <a
                href={`https://github.com/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.name)}/issues`}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t.issuesOf(repository)}
                className={`${inlineLink} wrap-anywhere`}
                data-testid="github-repository"
              >
                {repository}
              </a>
            </p>
            {link.broken && <Notice tone="error">{t.broken[link.broken]}</Notice>}
            <div className="flex flex-wrap gap-3">
              {link.broken && (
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
              )}
              <Button
                size="lg"
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  void unlink()
                }}
              >
                {t.unlink}
              </Button>
            </div>
          </>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </div>
    </Section>
  )
}
