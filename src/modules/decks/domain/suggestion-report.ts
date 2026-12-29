/**
 * An issue's address as the report page, the administration and the editor's e-mail may show it:
 * only when it is on GitHub, never a link the editor did not expect. `null` otherwise.
 */
export const githubIssueLink = (url: string | null | undefined): string | null =>
  typeof url === 'string' && url.startsWith('https://github.com/') ? url : null
