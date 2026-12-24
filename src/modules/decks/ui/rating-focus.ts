/** The « Avis » heading (`Section` gives `<id>-title` to its `<h2>`): focus lands there once a form has gone. */
export const RATINGS_HEADING_ID = 'avis-title'

/**
 * Moves the focus to the « Avis » heading. The form or block the visitor was in is replaced when
 * the page refreshes, and the focus would otherwise fall back to the page body.
 */
export function focusRatingsHeading(): void {
  document.getElementById(RATINGS_HEADING_ID)?.focus()
}
