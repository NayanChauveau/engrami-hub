import type { ReviewSource } from '../application/review'

/**
 * An edition's source in the review list: « source vérifiée » with the repository and the commit
 * (links for a public repository), or « source non vérifiée » (published with a deck token).
 */
export function EditionSource({ source }: { source: ReviewSource | null }) {
  if (!source) return <>source non vérifiée</>
  const repository = source.repositoryURL ? (
    <a href={source.repositoryURL} target="_blank" rel="noopener noreferrer">
      {source.repository}
    </a>
  ) : (
    source.repository
  )
  const commit = source.commitURL ? (
    <a href={source.commitURL} target="_blank" rel="noopener noreferrer">
      {source.commit}
    </a>
  ) : (
    source.commit
  )
  return (
    <>
      ✓ source vérifiée : {repository}
      {source.private ? ' (dépôt privé)' : null}, commit {commit}
    </>
  )
}
