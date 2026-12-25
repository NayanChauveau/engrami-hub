import { useSyncExternalStore } from 'react'

const noSubscription = () => () => undefined

/**
 * False in the server's HTML and while React hydrates it, true once the buttons have their handlers.
 * Until then a form's buttons stay disabled: a click on the server's button would be lost, or would
 * submit the form natively and reload the page (CI 48065217821 of 8 December 2026, « Révoquer le
 * code » did nothing; release of 13 December 2026, « Recevoir mon code » on the thanks page).
 */
export const useHydrated = () =>
  useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  )
