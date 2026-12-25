import '@/core/zod'
import { z } from 'zod'

/**
 * The look of every email, set by the `email` section of site.config.json. Each value is optional:
 * a missing one keeps the starter's. Values land in inline styles, so they are checked strictly
 * (six-digit colours, font lists without double quotes).
 */
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const fonts = z.string().regex(/^[A-Za-z0-9 ,'-]{1,120}$/)

export const emailThemeSchema = z
  .object({
    /** The wordmark's text; the site's display name by default. */
    wordmark: z.string().min(1).max(40).optional(),
    wordmarkItalic: z.boolean().optional(),
    titleItalic: z.boolean().optional(),
    serif: fonts.optional(),
    sans: fonts.optional(),
    /** Corners of the card and the button, in pixels. */
    radius: z.number().int().min(0).max(24).optional(),
    colors: z
      .object({
        page: color,
        card: color,
        text: color,
        muted: color,
        border: color,
        button: color,
        buttonText: color,
        accent: color,
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict()

export type EmailThemeSetting = z.infer<typeof emailThemeSchema>

export interface EmailTheme {
  wordmark: string | null
  wordmarkItalic: boolean
  titleItalic: boolean
  serif: string
  sans: string
  radius: number
  colors: {
    page: string
    card: string
    text: string
    muted: string
    border: string
    button: string
    buttonText: string
    accent: string
  }
}

export const defaultEmailTheme: EmailTheme = {
  wordmark: null,
  wordmarkItalic: false,
  titleItalic: false,
  serif: "Georgia, 'Times New Roman', serif",
  sans: 'Arial, Helvetica, sans-serif',
  radius: 6,
  colors: {
    page: '#f6f3ed',
    card: '#fffdf8',
    text: '#292d29',
    muted: '#555e50',
    border: '#d8d7ce',
    button: '#34492f',
    buttonText: '#ffffff',
    accent: '#7e302d',
  },
}

export function resolveEmailTheme(setting: EmailThemeSetting | undefined): EmailTheme {
  if (!setting) return defaultEmailTheme
  const { colors, ...rest } = setting
  const defined = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined),
  )
  const definedColors = Object.fromEntries(
    Object.entries(colors ?? {}).filter(([, value]) => value !== undefined),
  )
  return {
    ...defaultEmailTheme,
    ...defined,
    colors: { ...defaultEmailTheme.colors, ...definedColors },
  }
}
