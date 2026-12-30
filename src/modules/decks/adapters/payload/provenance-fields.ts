import type { Field } from 'payload'
import type { Provenance } from '../../domain/trusted-publishing'

/**
 * Where a verified publish built a version (`Provenance`, domain/trusted-publishing.ts): the
 * repository's id and `owner/name` at that time, its privacy, the commit, the ref, the workflow
 * and the run. `required` for a publish session, optional on a version.
 */
export const provenanceFields = (required: boolean): Field[] => [
  { name: 'repositoryId', label: 'Dépôt (id GitHub)', type: 'number', required },
  { name: 'repository', label: 'Dépôt', type: 'text', required },
  { name: 'private', label: 'Dépôt privé', type: 'checkbox', required },
  { name: 'sha', label: 'Commit', type: 'text', required },
  { name: 'ref', label: 'Ref', type: 'text', required },
  { name: 'workflowRef', label: 'Workflow', type: 'text', required },
  { name: 'runUrl', label: 'Exécution', type: 'text', required },
]

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null

/**
 * A stored `source` group back to a `Provenance`, `null` when the group is absent or empty (a
 * deck token publish). `repositoryId` arrives as a number from the Local API and as numeric text
 * from raw SQL (`numeric` column). Anything but an explicit `false` reads as private, so a
 * damaged row never shows a private repository's name.
 */
export function storedProvenance(group: unknown): Provenance | null {
  if (typeof group !== 'object' || group === null) return null
  const field = (key: string): unknown => Reflect.get(group, key)
  const sha = text(field('sha'))
  const repository = text(field('repository'))
  const repositoryId = Number(field('repositoryId'))
  if (sha === null || repository === null || !Number.isSafeInteger(repositoryId)) return null
  return {
    repositoryId,
    repository,
    private: field('private') !== false,
    sha,
    ref: text(field('ref')) ?? '',
    workflowRef: text(field('workflowRef')) ?? '',
    runUrl: text(field('runUrl')) ?? '',
  }
}
