'use client'
import { useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import type { PickableRepository } from '../application/github-links'
import { deckMessages, failureText } from '../messages'
import { failureOf, type GithubPickResult } from './results'

/**
 * The repositories of the installation the author administers, when several qualify: one button
 * each. The list and the state come from the server (the state's row holds the list; nothing of it
 * is in the address but the state's token, single use), `onLinked` runs once a pick is recorded.
 */
export function RepositoryPicker({
  locale,
  deckId,
  state,
  repositories,
  pick,
  onLinked,
}: {
  locale: Locale
  deckId: string
  state: string
  repositories: readonly PickableRepository[]
  pick: (deckId: string, repositoryId: number, state: string) => Promise<GithubPickResult>
  onLinked: () => void
}) {
  const messages = deckMessages[locale]
  const t = messages.github
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function choose(repository: PickableRepository) {
    setBusy(true)
    setMessage(null)
    try {
      const result = await pick(deckId, repository.id, state)
      if (result.ok) onLinked()
      else if (result.error === 'link_state') setMessage(t.pickErrors.state)
      else if (result.error === 'link_repository') setMessage(t.pickErrors.repository)
      else setMessage(failureText(messages, failureOf(result.error)))
    } catch {
      setMessage(messages.common.error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="font-semibold">{t.pickTitle}</p>
      <p className="text-muted-foreground">{t.pickIntro}</p>
      <ul className="flex flex-col gap-2">
        {repositories.map((repository) => {
          const label = `${repository.owner}/${repository.name}`
          return (
            <li key={repository.id}>
              <Button
                size="lg"
                type="button"
                variant="outline"
                disabled={busy}
                aria-label={t.pick(label)}
                onClick={() => {
                  void choose(repository)
                }}
              >
                {label}
              </Button>
            </li>
          )
        })}
      </ul>
      {message && <Notice tone="error">{message}</Notice>}
    </div>
  )
}
