import { repositoryURL, type Provenance } from '../domain/trusted-publishing'

/**
 * The author's homepage (`deck.json`, unverified), as « Deck website », only when it is an https
 * URL (never http, javascript:…). Never a source, and no issues link is derived from it.
 */
export function websiteURL(homepage: string | null): URL | null {
  if (!homepage) return null
  try {
    const url = new URL(homepage)
    return url.protocol === 'https:' && url.hostname ? url : null
  } catch {
    return null
  }
}

/**
 * « Report an error »: the issues of the repository a verified publish recorded, when it is
 * public (a private repository's name is not shown, nor its issues).
 */
export function issuesURL(source: Provenance | null): string | null {
  return source && !source.private ? `${repositoryURL(source)}/issues` : null
}
