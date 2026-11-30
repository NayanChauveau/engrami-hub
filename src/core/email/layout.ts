import { emailTheme as theme } from './theme'

/** Text for HTML: every email value goes through it. */
export const escapeEmailHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const text = `font-family:${theme.font};font-size:15px;line-height:24px;color:${theme.text};`

/** A paragraph; `small` for the fine print (validity, « vous n'avez rien demandé ? »). */
export const emailParagraph = (value: string, options: { small?: boolean } = {}) =>
  `<p style="margin:0 0 16px;${text}${options.small ? `font-size:13px;line-height:20px;color:${theme.muted};` : ''}">${escapeEmailHtml(value)}</p>`

/** The email's one action, as a button. */
export const emailButton = (href: string, label: string) =>
  `<p style="margin:8px 0 24px;"><a href="${escapeEmailHtml(href)}" style="display:inline-block;padding:14px 26px;border-radius:999px;background:${theme.primary};color:${theme.primaryText};font-family:${theme.font};font-size:15px;font-weight:bold;text-decoration:none;">${escapeEmailHtml(label)}</a></p>`

/** A separator between two languages of the same email. */
export const emailSeparator = () =>
  `<hr style="margin:24px 0;border:0;border-top:1px solid ${theme.border};">`

/**
 * A whole HTML email in the site's look (src/core/email/theme.ts): the site's name, a title,
 * then `body` (HTML made with the helpers above), on a card. Tables and inline styles only, as
 * email clients require.
 */
export function emailLayout(input: {
  lang: string
  title: string
  siteName: string
  body: string
}) {
  return `<!doctype html>
<html lang="${escapeEmailHtml(input.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeEmailHtml(input.title)}</title></head>
<body style="margin:0;padding:32px 16px;background:${theme.background};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:${theme.card};border:1px solid ${theme.border};border-radius:${theme.radius};"><tr><td style="padding:32px;">
<p style="margin:0 0 20px;font-family:${theme.font};font-size:15px;font-weight:bold;color:${theme.primary};">${escapeEmailHtml(input.siteName)}</p>
<h1 style="margin:0 0 20px;font-family:${theme.font};font-size:24px;line-height:32px;font-weight:bold;color:${theme.text};">${escapeEmailHtml(input.title)}</h1>
${input.body}
</td></tr></table>
</body></html>`
}
