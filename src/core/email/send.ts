import type { SendMailOptions } from 'nodemailer'
import { extensionsOf } from '@/core/modules/resolve'
import { mailSettings, parseSender, smtpTransport } from './smtp'

import type { EmailAttachment } from '../domain/email-document'

export type { EmailAttachment }

/** The attachments of one email, at most: beyond, the email is refused before it leaves. */
export const ATTACHMENTS_MAX = 10
export const ATTACHMENTS_MAX_BYTES = 10 * 1024 * 1024

/** One email ready to leave: its words already rendered. */
export interface OutgoingEmail {
  /** What it is, for the journal (« signInCode », « orderConfirmation »…). */
  kind: string
  to: string
  subject: string
  text: string
  html?: string
  /** The sender's name; none: the name of EMAIL_FROM. */
  fromName?: string
  /** Another sending address of the site (a subdomain for the circle's messages); none: EMAIL_FROM. */
  fromAddress?: string
  /** None: EMAIL_REPLY_TO. */
  replyTo?: string
  /** A stable message id (from a queue's key): a send repeated after a crash is the same message. */
  messageId?: string
  /** The one-click unsubscribe (RFC 8058). */
  unsubscribe?: { url: string; comment: string }
  /**
   * It carries a one-time code or link: its words never reach the journal (security rule 26), only
   * its subject, recipient and date.
   */
  secret?: boolean
  /** Files joined to it, at most ATTACHMENTS_MAX and ATTACHMENTS_MAX_BYTES in all; none: none. */
  attachments?: readonly EmailAttachment[]
}

/** What the journal keeps of an email that left at once. */
export interface SentEmail {
  kind: string
  to: string
  subject: string
  /** Null when the email was secret. */
  text: string | null
  /** The names of its attachments, never their content; absent without any. */
  attachments?: string[]
  sentAt: Date
  simulated: boolean
}

/**
 * The core's `email-journal` extension: the module that keeps the site's journal of emails
 * (notifications) records each email sent at once there.
 */
export interface EmailJournalExtension {
  record(payload: unknown, email: SentEmail): Promise<void>
}

const isJournal = (value: unknown): value is EmailJournalExtension =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'record') === 'function'

/** Payload, as far as the journal needs it. */
interface JournalPayload {
  config: { custom?: Record<string, unknown> }
}

/**
 * The site's one way out for an email: the site's address (EMAIL_FROM), the reply to EMAIL_REPLY_TO,
 * the recipients EMAIL_ALLOWED_RECIPIENTS allows (smtpTransport), one short-lived transport. Without
 * EMAIL_MODE=smtp nothing leaves (simulated). With `payload`, the email is written in the site's
 * journal of emails (the `email-journal` extension), its words left out when secret; a journal that
 * fails never stops the email, it is logged.
 */
export async function sendEmailNow(
  email: OutgoingEmail,
  options: {
    environment?: Record<string, string | undefined>
    payload?: JournalPayload
    log?: (error: unknown) => void
  } = {},
): Promise<'sent' | 'simulated'> {
  checkAttachments(email.attachments ?? [])
  const environment = options.environment ?? process.env
  const settings = mailSettings(environment as NodeJS.ProcessEnv)
  const simulated = !settings.smtp
  if (!simulated) {
    if (!settings.from && !email.fromAddress) throw new Error('EMAIL_FROM manquant.')
    const transport = smtpTransport(settings.smtp, environment)
    try {
      await transport.sendMail(envelope(email, settings))
    } finally {
      transport.close()
    }
  }
  if (options.payload) await journal(options.payload, email, simulated, options.log)
  return simulated ? 'simulated' : 'sent'
}

/** Too many attachments, or too heavy, are refused before anything leaves. */
function checkAttachments(attachments: readonly EmailAttachment[]) {
  const bytes = attachments.reduce((sum, file) => sum + file.content.byteLength, 0)
  if (attachments.length > ATTACHMENTS_MAX || bytes > ATTACHMENTS_MAX_BYTES)
    throw new Error(
      `Trop de pièces jointes : ${String(ATTACHMENTS_MAX)} au plus, ${String(ATTACHMENTS_MAX_BYTES / 1024 / 1024)} Mo en tout.`,
    )
}

/** The message as the transport takes it: the site's sender and reply unless the email says. */
export function envelope(
  email: OutgoingEmail,
  settings: ReturnType<typeof mailSettings>,
): SendMailOptions {
  const sender = parseSender(settings.from)
  const replyTo = email.replyTo ?? settings.replyTo
  return {
    from: { name: email.fromName ?? sender.name, address: email.fromAddress ?? sender.address },
    ...(replyTo ? { replyTo } : {}),
    to: email.to,
    subject: email.subject,
    text: email.text,
    ...(email.html ? { html: email.html } : {}),
    ...(email.messageId ? { messageId: email.messageId } : {}),
    ...(email.attachments?.length
      ? {
          attachments: email.attachments.map((file) => ({
            filename: file.filename,
            contentType: file.contentType,
            content: Buffer.from(file.content),
          })),
        }
      : {}),
    ...(email.unsubscribe
      ? {
          list: { unsubscribe: { url: email.unsubscribe.url, comment: email.unsubscribe.comment } },
          headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        }
      : {}),
  }
}

/** Writes the email in the site's journal of emails, its words left out when secret. */
async function journal(
  payload: JournalPayload,
  email: OutgoingEmail,
  simulated: boolean,
  log: ((error: unknown) => void) | undefined,
) {
  for (const extension of extensionsOf(payload, 'email-journal', isJournal))
    try {
      await extension.record(payload, {
        kind: email.kind,
        to: email.to,
        subject: email.subject,
        text: email.secret ? null : email.text,
        ...(email.attachments?.length
          ? { attachments: email.attachments.map((file) => file.filename) }
          : {}),
        sentAt: new Date(),
        simulated,
      })
    } catch (error) {
      log?.(error)
    }
}
