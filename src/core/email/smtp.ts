import nodemailer, { type SendMailOptions } from 'nodemailer'
import { site } from '@/core/site'

/** Real-sending settings shared by order emails, administrator emails and the CI test email. */
export interface MailSettings {
  /** Empty unless EMAIL_MODE=smtp: nothing is sent in simulated mode. */
  smtp: string
  /** Configured SMTP URL, even in simulated mode (CI test email before activation). */
  smtpURL: string
  from: string
  replyTo: string | undefined
}

export function mailSettings(environment: NodeJS.ProcessEnv = process.env): MailSettings {
  const smtpURL = environment['SMTP_URL']?.trim() || ''
  return {
    smtp: environment['EMAIL_MODE'] === 'smtp' ? smtpURL : '',
    smtpURL,
    from: environment['EMAIL_FROM']?.trim() || '',
    replyTo: environment['EMAIL_REPLY_TO']?.trim() || undefined,
  }
}

/** "Name <address>" or a bare address, as accepted for EMAIL_FROM. */
export function parseSender(value: string): { name: string; address: string } {
  const match = /^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(value)
  if (match?.[2])
    return { name: match[1]?.replace(/^"|"$/g, '') || site.identity.displayName, address: match[2] }
  return { name: site.identity.displayName, address: value.trim() }
}

/**
 * EMAIL_ALLOWED_RECIPIENTS: addresses or `@domain`, comma-separated. Empty (the default) allows
 * every recipient. A preproduction stage must set it (deploy/release.py): nobody else gets its
 * emails.
 */
export function allowedRecipients(
  environment: Record<string, string | undefined> = process.env,
): string[] {
  return (environment['EMAIL_ALLOWED_RECIPIENTS'] ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

type Recipients = string | { address: string } | (string | { address: string })[] | undefined

const addressOf = (item: string | { address: string }) =>
  (typeof item === 'string' ? (/<([^<>]+)>\s*$/.exec(item)?.[1] ?? item) : item.address)
    .trim()
    .toLowerCase()

/** The recipients of a field the list allows; the list empty: all of them. */
export function keepAllowed(recipients: Recipients, allowed: readonly string[]): Recipients {
  if (!allowed.length || recipients === undefined) return recipients
  const list: (string | { address: string })[] = Array.isArray(recipients)
    ? recipients
    : [recipients]
  const items = list.flatMap((item): (string | { address: string })[] =>
    typeof item === 'string' ? item.split(',').filter((part) => part.trim()) : [item],
  )
  const kept = items.filter((item) => {
    const address = addressOf(item)
    return allowed.some((rule) =>
      rule.startsWith('@') ? address.endsWith(rule) : address === rule,
    )
  })
  return kept.length ? kept : undefined
}

/**
 * One short-lived transport per message, with bounded timeouts so a stuck server never blocks the
 * jobs. With EMAIL_ALLOWED_RECIPIENTS set, recipients outside it are dropped from to, cc and bcc,
 * and a message left without any is not sent at all (one log line, without the address).
 */
export function smtpTransport(
  smtp: string,
  environment: Record<string, string | undefined> = process.env,
) {
  const url = new URL(smtp)
  for (const name of ['connectionTimeout', 'greetingTimeout', 'socketTimeout'])
    url.searchParams.set(name, '15000')
  const transport = nodemailer.createTransport(url.toString())
  const allowed = allowedRecipients(environment)
  if (!allowed.length) return transport
  const send = transport.sendMail.bind(transport) as (message: SendMailOptions) => Promise<unknown>
  const filtered = async (message: SendMailOptions) => {
    const to = keepAllowed(message.to as Recipients, allowed)
    const cc = keepAllowed(message.cc as Recipients, allowed)
    const bcc = keepAllowed(message.bcc as Recipients, allowed)
    if (!to && !cc && !bcc) {
      console.info('Email non envoyé : aucun destinataire dans EMAIL_ALLOWED_RECIPIENTS.')
      return { accepted: [], rejected: [], pending: [], messageId: '', response: 'not sent' }
    }
    return send({ ...message, to, cc, bcc })
  }
  return Object.assign(transport, { sendMail: filtered as unknown as typeof transport.sendMail })
}
