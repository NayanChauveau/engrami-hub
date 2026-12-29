/** The decks the « Suggérer une correction » journey finds (tests/e2e/suggest-fix.setup.ts publishes them). */
export const SUGGEST_FIX_SEED = {
  /** Signs in by magic link (the local mailbox, `ACCOUNTS_TEST_MAILBOX`). */
  author: { email: 'seed-suggest-author@example.test', handle: 'ada-corrige' },
  /** The deck the journey links to the fake GitHub; its note's guid holds a `/`. */
  linked: {
    deckId: 'capitales',
    name: 'Capitales d’Europe',
    guid: 'capitales/fr-1',
    front: 'Quelle est la capitale de la France ?',
    back: 'Pariss',
  },
  /** An approved deck its author never links: no button. */
  unlinked: {
    deckId: 'sans-lien',
    name: 'Fleuves sans lien',
    guid: 'fleuves-1',
    front: 'Quel fleuve traverse Paris ?',
    back: 'La Seine',
  },
} as const
