import type { EmailAdapter } from 'payload'
import { mailSettings, parseSender } from './smtp'
import { sendEmailNow } from './send'

/** Payload's recipients (an address, an { address }, or a list) as one header line. */
function recipients(to: unknown): string {
  const list: unknown[] = Array.isArray(to) ? to : to ? [to] : []
  return list
    .map((item) => (typeof item === 'string' ? item : String(Reflect.get(Object(item), 'address'))))
    .join(', ')
}

/**
 * Administrator emails (forgotten password, account verification), separate from order emails.
 * SMTP uses the same EMAIL_MODE/SMTP_URL/EMAIL_FROM/EMAIL_REPLY_TO settings as orders. Simulated
 * mode sends nothing and logs no content: a reset link must never reach the logs.
 */
export function authEmailAdapter(environment: NodeJS.ProcessEnv = process.env): EmailAdapter {
  const settings = mailSettings(environment)
  const sender = parseSender(settings.from || 'no-reply@localhost')
  return ({ payload }) => ({
    name: settings.smtp ? 'smtp' : 'simulated',
    defaultFromAddress: sender.address,
    defaultFromName: sender.name,
    sendEmail: async (message) => {
      if (!settings.smtp) {
        payload.logger.info('Email d’administration simulé : aucun envoi (EMAIL_MODE=smtp requis).')
        return { simulated: true }
      }
      // Through the site's one sender, in its journal without its words: a reset link is a login.
      const html = typeof message.html === 'string' ? message.html : undefined
      await sendEmailNow(
        {
          kind: 'administration',
          to: recipients(message.to),
          subject: message.subject ?? '',
          text: typeof message.text === 'string' ? message.text : '',
          ...(html ? { html } : {}),
          secret: true,
        },
        {
          environment,
          payload,
          log: (err) => {
            payload.logger.warn({ err }, 'Journal des emails')
          },
        },
      )
      return { sent: true }
    },
  })
}
