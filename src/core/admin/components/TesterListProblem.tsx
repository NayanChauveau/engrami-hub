'use client'

import { useField, useFormSubmitted } from '@payloadcms/ui'
import { testerListProblem } from '@/core/domain/tester-list'

/**
 * Under « Comptes de test » (erreur-comptes-test-cote-client): after a refused save, the wrong line
 * named from the list as it is shown, whatever the server's answers say. Payload sends the form's
 * state 250 ms after the last key without validating it; an answer that comes back after the
 * refused save marks the field valid again and hides its message (its merge: an unvalidated field
 * counts as valid). Shown only while Payload's own message is not, so never twice.
 */
export function TesterListProblem() {
  const { value, showError } = useField<string>({})
  const submitted = useFormSubmitted()
  const problem = testerListProblem(typeof value === 'string' ? value : '')
  if (!submitted || showError || problem === true) return null
  return (
    <p
      role="alert"
      data-tester-list-problem=""
      style={{ color: 'var(--theme-error-500)', margin: 'calc(var(--base) / 4) 0 0' }}
    >
      {problem}
    </p>
  )
}
