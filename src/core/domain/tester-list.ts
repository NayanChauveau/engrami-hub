// The « Comptes de test » list (maintenance, site settings), with nothing of the server: the
// global checks it on save, and the administration's page names the wrong line from what is shown.

/** The addresses of a « Comptes de test » list: one per line, any case, blanks and spaces ignored. */
export function testerEmails(list: string | null | undefined): Set<string> {
  return new Set(
    (list ?? '')
      .split(/[\s,;]+/)
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line.includes('@')),
  )
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Why a « Comptes de test » list cannot be saved: the first line that is not an email address,
 * by its number. Only checked on save: while someone types, every line is a draft.
 */
export function testerListProblem(list: string | null | undefined): string | true {
  const lines = (list ?? '').split('\n')
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (line && !EMAIL.test(line))
      return `Ligne ${String(index + 1)} : « ${line} » n’est pas une adresse email. Une adresse par ligne.`
  }
  return true
}

/**
 * The list as it is saved: one address per line, in lower case, each once, no blank line. A list
 * with a wrong line is left as typed: Payload runs this hook before the check, which must still see
 * the line, at its number.
 */
export function tidyTesterList(list: string | null | undefined): string {
  if (testerListProblem(list) !== true) return list ?? ''
  return [...testerEmails(list)].join('\n')
}
