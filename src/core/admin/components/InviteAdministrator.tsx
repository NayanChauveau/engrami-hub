'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { Button, CopyToClipboard, useConfig, useTranslation } from '@payloadcms/ui'
import { useMutation } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useId, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import '@/core/zod'
import { z } from 'zod'
import { accessMessagesFor, responseMessage } from '@/core/admin/messages'
import { useFieldFocus } from '@/core/forms/field-focus'
import { QueryIsland } from '@/core/query/QueryIsland'

type Result =
  | { delivery: 'email'; email: string }
  | { delivery: 'link'; email: string; link: string; expiresAt: string }

function isResult(value: unknown): value is Result {
  if (typeof value !== 'object' || value === null) return false
  if (!('delivery' in value) || !('email' in value) || typeof value.email !== 'string') return false
  if (value.delivery === 'email') return true
  return (
    value.delivery === 'link' &&
    'link' in value &&
    typeof value.link === 'string' &&
    'expiresAt' in value &&
    typeof value.expiresAt === 'string'
  )
}

/** The invitation's fields, in the order they are shown (focus follows it). */
const ORDER = ['email', 'name'] as const
interface Values {
  email: string
  name: string
}

/** Above the administrators list: invite by email; the link is shown once if emails are simulated. */
export function InviteAdministrator() {
  return (
    <QueryIsland>
      <InviteForm />
    </QueryIsland>
  )
}

/**
 * React Hook Form with zod (STARTER.md, « Lectures, écritures et formulaires »): no native bubble,
 * checked at the first blur then while correcting, the first wrong field focused. The invitation is
 * a mutation, never optimistic: a creation whose answer (the email sent, or the link shown once)
 * decides what follows. The server checks everything again.
 */
function InviteForm() {
  const { i18n } = useTranslation()
  const t = accessMessagesFor(i18n.language)
  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const router = useRouter()
  const id = useId()
  const schema = useMemo(
    () =>
      z.object({
        email: z
          .string()
          .trim()
          .pipe(z.email({ error: t.emailInvalid })),
        name: z.string().trim().min(1, t.nameRequired).max(100, t.nameRequired),
      }),
    [t],
  )
  const {
    register,
    handleSubmit,
    reset,
    setFocus,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', name: '' },
    mode: 'onTouched',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { onInvalid } = useFieldFocus<Values>({ order: ORDER, setFocus })
  const invite = useMutation({
    mutationFn: async (values: Values): Promise<Result> => {
      const response = await fetch(`${serverURL}${api}/users/invite`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      }).catch(() => null)
      if (!response) throw new Error(t.failed)
      if (!response.ok) throw new Error((await responseMessage(response)) ?? t.failed)
      const body: unknown = await response.json().catch(() => null)
      if (!isResult(body)) throw new Error(t.failed)
      return body
    },
    onSuccess: () => {
      reset()
      router.refresh()
    },
  })
  const result = invite.isSuccess ? invite.data : null
  const pending = invite.isPending

  const expiresAt =
    result?.delivery === 'link'
      ? new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'fr-FR', {
          dateStyle: 'long',
          timeStyle: 'short',
        }).format(new Date(result.expiresAt))
      : ''
  const described = (name: keyof Values) =>
    errors[name] ? { 'aria-invalid': true, 'aria-describedby': `${id}-${name}-error` } : {}

  return (
    <section aria-labelledby={`${id}-title`} style={{ marginBottom: 'var(--base)' }}>
      <h2 id={`${id}-title`} style={{ fontSize: '1.1rem', marginBottom: 'calc(var(--base) / 2)' }}>
        {t.inviteTitle}
      </h2>
      <p>{t.inviteHelp}</p>
      <form
        noValidate
        onSubmit={(event) =>
          void handleSubmit((values) => {
            invite.mutate(values)
          }, onInvalid)(event)
        }
        style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--base)', alignItems: 'flex-start' }}
      >
        <div className="field-type text" style={{ flex: '1 1 16rem' }}>
          <label className="field-label" htmlFor={`${id}-email`}>
            {t.email}
          </label>
          <div className="field-type__wrap">
            <input
              id={`${id}-email`}
              type="email"
              required
              autoComplete="off"
              {...described('email')}
              {...register('email')}
            />
          </div>
          {errors.email?.message ? (
            <p id={`${id}-email-error`} style={{ color: 'var(--theme-error-500)' }}>
              {errors.email.message}
            </p>
          ) : null}
        </div>
        <div className="field-type text" style={{ flex: '1 1 12rem' }}>
          <label className="field-label" htmlFor={`${id}-name`}>
            {t.name}
          </label>
          <div className="field-type__wrap">
            <input
              id={`${id}-name`}
              type="text"
              required
              maxLength={100}
              {...described('name')}
              {...register('name')}
            />
          </div>
          {errors.name?.message ? (
            <p id={`${id}-name-error`} style={{ color: 'var(--theme-error-500)' }}>
              {errors.name.message}
            </p>
          ) : null}
        </div>
        <Button type="submit" buttonStyle="secondary" disabled={pending} margin={false}>
          {pending ? t.inviting : t.invite}
        </Button>
      </form>
      <div role="status" aria-live="polite">
        {invite.isError ? (
          <p style={{ color: 'var(--theme-error-500)' }}>{invite.error.message}</p>
        ) : null}
        {result?.delivery === 'email' ? <p>{t.sent(result.email)}</p> : null}
        {result?.delivery === 'link' ? (
          <div>
            <p>{t.linkTitle(result.email)}</p>
            <div className="field-type text">
              <label className="field-label" htmlFor={`${id}-link`}>
                {t.linkLabel}
              </label>
              <div
                className="field-type__wrap"
                style={{ display: 'flex', gap: 'calc(var(--base) / 2)', alignItems: 'center' }}
              >
                <input id={`${id}-link`} readOnly value={result.link} />
                <CopyToClipboard value={result.link} />
              </div>
            </div>
            <p>
              <strong>{t.linkWarning(expiresAt)}</strong>
            </p>
          </div>
        ) : null}
      </div>
    </section>
  )
}
