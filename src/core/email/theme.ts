/**
 * The site's look in emails (src/core/email/layout.ts): the light theme of src/styles/theme.css,
 * as literal values, since email clients read no CSS variables.
 */
export const emailTheme = {
  background: '#fbfaff',
  card: '#ffffff',
  border: '#e4e2f3',
  text: '#1b1a2e',
  muted: '#5b5a72',
  primary: '#4f46e5',
  primaryText: '#ffffff',
  radius: '14px',
  font: "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
} as const
