import { appendFile } from 'node:fs/promises'
import { emailButton, emailLayout, emailParagraph } from '@/core/email/layout'
import { mailSettings, parseSender, smtpTransport } from '@/core/email/smtp'
import { logger } from '@/core/logger'
import { site } from '@/core/site'
import type { AccountEmails, AccountLinkMessage } from '../../application/sign-in-link'
import { accountLocale, accountMessages } from '../../messages'

type Environment = Record<string, string | undefined>

type EmailKind = 'signInEmail' | 'deletionEmail'

/** A visitor email, plain text and an HTML version in the site's look, with one button. */
function renderLinkEmail(kind: EmailKind, message: AccountLinkMessage, siteName: string) {
  const locale = accountLocale(message.locale)
  const t = accountMessages[locale][kind]
  const colon = locale === 'fr' ? ' :' : ':'
  const text = [
    t.intro,
    `${t.action}${colon}\n${message.url}`,
    t.validity,
    t.ignore,
    siteName,
  ].join('\n\n')
  const html = emailLayout({
    lang: locale,
    title: t.title,
    siteName,
    body: [
      emailParagraph(t.intro),
      emailButton(message.url, t.action),
      emailParagraph(t.validity, { small: true }),
      emailParagraph(t.ignore, { small: true }),
    ].join('\n'),
  })
  return { subject: t.subject(siteName), text, html }
}

/** The sign-in email: the magic link, valid 15 minutes. */
export const renderSignInEmail = (message: AccountLinkMessage, siteName: string) =>
  renderLinkEmail('signInEmail', message, siteName)

/** The email that confirms the deletion of the account: Better Auth's link, valid 24 hours. */
export const renderDeletionEmail = (message: AccountLinkMessage, siteName: string) =>
  renderLinkEmail('deletionEmail', message, siteName)

const loopback = (url: string | undefined) => {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url ?? '').hostname)
  } catch {
    return false
  }
}

/**
 * The file where tests read the visitor emails (one JSON line each), like `DEMO_ORDER_FILE`.
 * Never in production, except the suite's own local production server: tests/run.mjs alone sets
 * ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION, and it is honoured for a loopback APP_URL only.
 */
export function testMailboxFile(environment: Environment): string | undefined {
  const file = environment['ACCOUNTS_TEST_MAILBOX']?.trim()
  if (!file) return undefined
  if (environment['NODE_ENV'] !== 'production') return file
  const localProduction =
    environment['ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION'] === 'true' &&
    loopback(environment['APP_URL'])
  return localProduction ? file : undefined
}

/**
 * The visitor emails through the starter's SMTP settings (EMAIL_MODE, SMTP_URL, EMAIL_FROM,
 * EMAIL_REPLY_TO), like the administrator emails. Simulated mode sends nothing and logs neither
 * the address nor the link: a sign-in link is a login, a deletion link deletes the account.
 */
export function accountEmails(
  options: { environment?: Environment; log?: (line: string) => void } = {},
): AccountEmails {
  const environment = options.environment ?? process.env
  const log =
    options.log ??
    ((line: string) => {
      logger.info(line)
    })
  // Only the EMAIL_* and SMTP_* entries are read.
  const settings = mailSettings(environment as NodeJS.ProcessEnv)
  const sender = parseSender(settings.from || 'no-reply@localhost')
  const mailbox = testMailboxFile(environment)
  const send = async (kind: EmailKind, message: AccountLinkMessage) => {
    const email = renderLinkEmail(kind, message, site.identity.displayName)
    if (mailbox) {
      const { to, locale, url } = message
      const entry = { kind, to, locale, url, subject: email.subject, text: email.text }
      await appendFile(mailbox, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    }
    if (!settings.smtp) {
      log(
        kind === 'signInEmail'
          ? 'E-mail de connexion simulé : aucun envoi (EMAIL_MODE=smtp requis).'
          : 'E-mail de suppression de compte simulé : aucun envoi (EMAIL_MODE=smtp requis).',
      )
      return
    }
    const transport = smtpTransport(settings.smtp)
    try {
      await transport.sendMail({
        from: { name: sender.name, address: sender.address },
        ...(settings.replyTo ? { replyTo: settings.replyTo } : {}),
        to: message.to,
        subject: email.subject,
        text: email.text,
        html: email.html,
      })
    } finally {
      transport.close()
    }
  }
  return {
    sendSignInLink: (message) => send('signInEmail', message),
    sendDeletionLink: (message) => send('deletionEmail', message),
  }
}
