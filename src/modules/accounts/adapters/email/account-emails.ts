import { appendFile } from 'node:fs/promises'
import { renderEmailHtml } from '@/core/email/layout'
import { mailSettings } from '@/core/email/smtp'
import { sendEmailNow } from '@/core/email/send'
import { logger } from '@/core/logger'
import { site } from '@/core/site'
import type {
  AccountCodeMessage,
  AccountEmails,
  AccountLinkMessage,
} from '../../application/sign-in-link'
import { accountLocale, accountMessages } from '../../messages'

type Environment = Record<string, string | undefined>

type EmailKind = 'signInEmail' | 'deletionEmail'
type CodeKind = 'signInCode' | 'passkeyCode'

const brandOf = (siteName: string) => ({ name: siteName, domain: site.identity.domain })

/** A visitor email, plain text and the site's HTML envelope with one button. */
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
  const html = renderEmailHtml(
    {
      locale,
      preheader: t.intro,
      eyebrow: '',
      title: t.title,
      intro: t.intro,
      sections: [],
      action: { label: t.action, url: message.url },
      notes: [{ text: t.validity }, { text: t.ignore }],
    },
    brandOf(siteName),
  )
  return { subject: t.subject(siteName), text, html }
}

/** The sign-in code email: the 6 digits in large type, no link, valid 10 minutes. */
export const renderSignInCodeEmail = (message: AccountCodeMessage, siteName: string) =>
  renderCodeEmail('signInCode', message, siteName)

/** The code asked before a passkey is added (CPT-101): the same letter, its own words. */
export const renderPasskeyCodeEmail = (message: AccountCodeMessage, siteName: string) =>
  renderCodeEmail('passkeyCode', message, siteName)

function renderCodeEmail(
  kind: 'signInCode' | 'passkeyCode',
  message: AccountCodeMessage,
  siteName: string,
) {
  const locale = accountLocale(message.locale)
  const t = accountMessages[locale][kind]
  const text = [t.intro, message.code, t.validity, t.ignore, siteName].join('\n\n')
  const html = renderEmailHtml(
    {
      locale,
      preheader: t.intro,
      eyebrow: '',
      title: t.title,
      intro: t.intro,
      code: message.code,
      sections: [],
      notes: [{ text: t.validity }, { text: t.ignore }],
    },
    brandOf(siteName),
  )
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
  options: {
    environment?: Environment
    log?: (line: string) => void
    /** The site's Payload, for the journal of emails (opened on use); none: not journaled. */
    journal?: () => Promise<{ config: { custom?: Record<string, unknown> } }>
  } = {},
): AccountEmails {
  const environment = options.environment ?? process.env
  const log =
    options.log ??
    ((line: string) => {
      logger.info(line)
    })
  // Only the EMAIL_* and SMTP_* entries are read.
  const settings = mailSettings(environment as NodeJS.ProcessEnv)
  /** Through the site's one sender, journaled without its words: a code or a link is a login. */
  const sendNow = async (
    kind: string,
    to: string,
    email: { subject: string; text: string; html: string },
  ) => {
    const payload = await options.journal?.()
    await sendEmailNow(
      { kind, to, subject: email.subject, text: email.text, html: email.html, secret: true },
      {
        environment,
        ...(payload ? { payload } : {}),
        log: (err) => {
          logger.warn({ err }, 'Journal des emails : email de compte non noté.')
        },
      },
    )
  }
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
    await sendNow(kind, message.to, email)
  }
  const sendCode = async (message: AccountCodeMessage, kind: CodeKind = 'signInCode') => {
    const email = (kind === 'passkeyCode' ? renderPasskeyCodeEmail : renderSignInCodeEmail)(
      message,
      site.identity.displayName,
    )
    if (mailbox) {
      const { to, locale, code } = message
      const entry = {
        kind,
        to,
        locale,
        code,
        subject: email.subject,
        text: email.text,
      }
      await appendFile(mailbox, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    }
    if (!settings.smtp) {
      log('E-mail de code simulé : aucun envoi (EMAIL_MODE=smtp requis).')
      return
    }
    await sendNow(kind, message.to, email)
  }
  return {
    sendSignInCode: (message: AccountCodeMessage) => sendCode(message),
    sendPasskeyCode: (message: AccountCodeMessage) => sendCode(message, 'passkeyCode'),
    sendSignInLink: (message) => send('signInEmail', message),
    sendDeletionLink: (message) => send('deletionEmail', message),
  }
}
