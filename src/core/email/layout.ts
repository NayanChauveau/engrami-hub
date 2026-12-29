/**
 * Every email of the site rendered from its document (src/core/domain/email-document.ts): HTML for mail clients and
 * plain text as the fallback part. The layout uses tables and inline styles only, the one dialect
 * every mail client (Gmail, Outlook, Apple Mail) renders consistently. Colours, fonts, corners and
 * the wordmark come from the site's `email` setting (theme.ts), the rest is the same for all sites.
 */
import { site } from '@/core/site'
import type {
  EmailBrand,
  EmailDocument,
  EmailImage,
  EmailSection,
} from '@/core/domain/email-document'
import { resolveEmailTheme, type EmailTheme } from './theme'

/** The site's look, from site.config.json. */
export const siteEmailTheme: EmailTheme = resolveEmailTheme(site.email)

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderEmailText(doc: EmailDocument) {
  const colon = doc.locale === 'fr' ? ' : ' : ': '
  const blocks: string[] = []
  // The heading, or the item that carries it, as in the HTML.
  blocks.push(
    doc.item ? [doc.item.by, doc.item.title, doc.item.meta].filter(Boolean).join('\n') : doc.title,
  )
  if (doc.greeting) blocks.push(doc.greeting)
  if (doc.intro) blocks.push(doc.intro)
  if (doc.code) blocks.push(doc.code)
  if (doc.card) blocks.push([doc.card.label, doc.card.title, doc.card.meta].join('\n'))
  for (const section of doc.sections) {
    const lines = [
      ...(section.heading ? [section.heading + colon.trimEnd()] : []),
      ...(section.rows ?? []).map(([label, value]) => `${label}${colon}${value}`),
      ...(section.lines ?? []),
    ]
    if (lines.length) blocks.push(lines.join('\n'))
  }
  if (doc.action)
    blocks.push(
      `${doc.action.label}${colon.trimEnd()}\n${doc.action.url}${doc.action.note ? `\n${doc.action.note}` : ''}`,
    )
  if (doc.action && doc.secondAction)
    blocks.push(`${doc.secondAction.label}${colon.trimEnd()}\n${doc.secondAction.url}`)
  for (const note of doc.notes)
    blocks.push(note.link ? `${note.text}\n${note.link.url}` : note.text)
  if (doc.closing) blocks.push(doc.closing)
  if (doc.signature) blocks.push(`${doc.signature.label}\n${doc.signature.url}`)
  return blocks.join('\n\n')
}

const italic = (on: boolean) => (on ? 'font-style:italic;' : '')

/** Wordmark, eyebrow, card and footer around any body: the envelope shared by every email. */
export function emailFrame(
  input: {
    lang: string
    title: string
    preheader: string
    /** Table rows (`<tr>`) or any HTML; free content is wrapped in a row. */
    body: string
    eyebrow?: string
    footer?: string
  },
  brand: EmailBrand,
  theme: EmailTheme = siteEmailTheme,
) {
  const { colors } = theme
  const wordmark = theme.wordmark ?? brand.name
  const eyebrow = input.eyebrow
    ? `<span style="display:block;font-family:${theme.sans};font-size:11px;line-height:16px;font-style:normal;letter-spacing:2px;text-transform:uppercase;color:${colors.muted};">${escapeHtml(input.eyebrow)}</span>`
    : ''
  const body = input.body.trimStart().startsWith('<tr') ? input.body : row(input.body)
  return `<!doctype html>
<html lang="${input.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(input.title)}</title></head>
<body style="margin:0;padding:0;background:${colors.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${colors.page};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="background:${colors.card};border:1px solid ${colors.border};border-radius:${theme.radius}px;padding:32px 32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:0 0 24px;font-family:${theme.serif};font-size:26px;line-height:30px;${italic(theme.wordmarkItalic)}color:${colors.text};">${escapeHtml(wordmark)}${eyebrow}</td></tr>
${body}
</table></td></tr>
${input.footer ? `<tr><td style="padding:24px 4px 0;font-family:${theme.sans};font-size:13px;line-height:20px;color:${colors.muted};">${input.footer}</td></tr>` : ''}
</table></td></tr></table>
</body></html>`
}

function row(content: string, padding = '0 0 20px') {
  return `<tr><td style="padding:${padding};">${content}</td></tr>`
}

/**
 * How a site lays out its emails (`@slot/EmailLayout`): the same document, brand and theme as the
 * kit's own layout, HTML out. Absent, the kit's layout below answers.
 */
export type EmailLayout = (doc: EmailDocument, brand: EmailBrand, theme: EmailTheme) => string

let siteLayout: EmailLayout | null = null

/**
 * Sets the site's email layout, read from `@slot/EmailLayout` by src/payload.config.ts (the core
 * and the modules never import a slot). `null` gives the kit's layout back.
 */
export function configureEmailLayout(layout: EmailLayout | null) {
  siteLayout = layout
}

/** Every email's HTML: the site's layout when it has one, else the kit's. */
export function renderEmailHtml(
  doc: EmailDocument,
  brand: EmailBrand,
  theme: EmailTheme = siteEmailTheme,
) {
  return (siteLayout ?? kitEmailLayout)(doc, brand, theme)
}

/** The kit's own layout: tables and inline styles, coloured by the site's `email` setting. */
export function kitEmailLayout(
  doc: EmailDocument,
  brand: EmailBrand,
  theme: EmailTheme = siteEmailTheme,
) {
  const { colors, sans, serif } = theme
  const paragraph = (text: string, style = '') =>
    `<p style="margin:0 0 16px;font-family:${sans};font-size:15px;line-height:24px;color:${colors.text};${style}">${escapeHtml(text)}</p>`
  const small = (html: string, style = '') =>
    `<p style="margin:0 0 10px;font-family:${sans};font-size:13px;line-height:20px;color:${colors.muted};${style}">${html}</p>`
  const img = (image: EmailImage, style: string, width: number) =>
    `<img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt)}" width="${width}" style="display:block;border:0;${style}">`

  function sectionHtml(section: EmailSection) {
    // Above the heading, the section's full width; the plain text leaves it out (renderEmailText).
    const picture = section.image
      ? `<div style="margin:0 0 12px;">${img(section.image, 'width:100%;height:auto;', 496)}</div>`
      : ''
    const heading = section.heading
      ? `<p style="margin:0 0 8px;font-family:${sans};font-size:12px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${colors.muted};">${escapeHtml(section.heading)}</p>`
      : ''
    const rows = section.rows ?? []
    const table = rows.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows
          .map(([label, value], index) => {
            const total = section.totalRow && index === rows.length - 1
            const border = total
              ? `border-top:1px solid ${colors.text};`
              : `border-bottom:1px solid ${colors.border};`
            const weight = total ? 'font-weight:bold;' : ''
            const cell = `padding:10px 0;font-family:${sans};font-size:15px;line-height:22px;color:${colors.text};${border}${weight}`
            return `<tr><td style="${cell}">${escapeHtml(label)}</td><td align="right" style="${cell}text-align:right;">${escapeHtml(value)}</td></tr>`
          })
          .join('')}</table>`
      : ''
    const lines = section.lines?.length
      ? `<p style="margin:0;font-family:${sans};font-size:15px;line-height:24px;color:${colors.text};">${section.lines.map(escapeHtml).join('<br>')}</p>`
      : ''
    return row(`${picture}${heading}${table}${lines}`, '0 0 24px')
  }

  const image = doc.image ? row(img(doc.image, 'width:100%;height:auto;', 496)) : ''
  const item = doc.item
    ? row(
        `<p style="margin:0;font-family:${sans};font-size:13px;line-height:19px;font-weight:bold;color:${colors.text};">${escapeHtml(doc.item.by)}</p>
<p style="margin:4px 0;font-family:${serif};font-size:22px;line-height:28px;${italic(theme.titleItalic)}color:${colors.text};">${escapeHtml(doc.item.title)}</p>
${doc.item.meta ? `<p style="margin:0;font-family:${sans};font-size:13px;line-height:19px;color:${colors.muted};">${escapeHtml(doc.item.meta)}</p>` : ''}`,
        '0 0 24px',
      )
    : ''
  const size = doc.titleLarge
    ? 'font-size:44px;line-height:46px;'
    : 'font-size:30px;line-height:34px;'
  const heading = doc.item
    ? ''
    : row(
        `<h1 style="margin:0;font-family:${serif};${size}font-weight:normal;${italic(theme.titleItalic)}color:${colors.text};">${escapeHtml(doc.title)}</h1>`,
      )
  const code = doc.code
    ? row(
        `<p style="margin:0;font-family:${sans};font-size:34px;line-height:44px;letter-spacing:8px;font-weight:bold;color:${colors.text};">${escapeHtml(doc.code)}</p>`,
        '0 0 24px',
      )
    : ''
  const card = doc.card
    ? row(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${colors.text};border-radius:${theme.radius}px;"><tr>
${doc.card.image ? `<td width="52" style="padding:14px 0 14px 14px;vertical-align:middle;">${img(doc.card.image, 'width:52px;height:auto;', 52)}</td>` : ''}
<td style="padding:14px;vertical-align:middle;">
<p style="margin:0;font-family:${sans};font-size:11px;line-height:14px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:${colors.text};">${escapeHtml(doc.card.label)}</p>
<p style="margin:2px 0;font-family:${serif};font-size:20px;line-height:26px;${italic(theme.titleItalic)}color:${colors.text};">${escapeHtml(doc.card.title)}</p>
<p style="margin:0;font-family:${sans};font-size:13px;line-height:19px;color:${colors.muted};">${escapeHtml(doc.card.meta)}</p>
</td></tr></table>`,
        '0 0 24px',
      )
    : ''
  const buttonHtml = (link: { label: string; url: string }, secondary: boolean) => {
    const look = secondary
      ? `border:1px solid ${colors.text};background:${colors.card};`
      : `border:1px solid ${colors.button};background:${colors.button};`
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="${look}border-radius:${theme.radius}px;">
<a href="${escapeHtml(link.url)}" style="display:block;padding:16px 24px;font-family:${sans};font-size:15px;line-height:20px;font-weight:bold;letter-spacing:0.3px;color:${secondary ? colors.text : colors.buttonText};text-decoration:none;">${escapeHtml(link.label)}</a>
</td></tr></table>`
  }
  // K8b: the second answer, always quiet, 12 px under the first.
  const second =
    doc.action && doc.secondAction
      ? `<div style="height:12px;line-height:12px;">&nbsp;</div>${buttonHtml(doc.secondAction, true)}`
      : ''
  const action = doc.action
    ? row(
        `${buttonHtml(doc.action, doc.action.variant === 'secondary')}${second}${doc.action.note ? small(escapeHtml(doc.action.note), 'margin:10px 0 0;') : ''}`,
        '4px 0 24px',
      )
    : ''
  const notes = doc.notes
    .map((note) =>
      small(
        `${escapeHtml(note.text)}${
          note.link
            ? ` <a href="${escapeHtml(note.link.url)}" style="color:${colors.muted};text-decoration:underline;">${escapeHtml(note.link.label)}</a>`
            : ''
        }`,
      ),
    )
    .join('')
  const body = [
    image,
    item,
    heading,
    doc.greeting || doc.intro
      ? row(
          `${doc.greeting ? paragraph(doc.greeting, doc.intro ? '' : 'margin-bottom:0;') : ''}${doc.intro ? paragraph(doc.intro, 'margin-bottom:0;') : ''}`,
        )
      : '',
    code,
    card,
    ...doc.sections.map(sectionHtml),
    action,
    notes ? row(notes, '0 0 16px') : '',
  ]
    .filter(Boolean)
    .join('\n')
  const footer = [
    doc.closing ? escapeHtml(doc.closing) : '',
    doc.signature
      ? `<a href="${escapeHtml(doc.signature.url)}" style="color:${colors.accent};text-decoration:none;font-family:${serif};font-size:15px;">${escapeHtml(doc.signature.label)}</a>`
      : '',
  ]
    .filter(Boolean)
    .join('<br>')
  return emailFrame(
    {
      lang: doc.locale,
      title: doc.title,
      preheader: doc.preheader,
      body,
      eyebrow: doc.eyebrow,
      footer,
    },
    brand,
    theme,
  )
}
