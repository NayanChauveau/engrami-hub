'use client'

import { fr } from 'date-fns/locale/fr'
import type { ReactNode } from 'react'
import { registerLocale, setDefaultLocale } from 'react-datepicker'

// The French of the date picker, from the administration's first load (kit-dates-admin-francais):
// Payload registers it only once its translations have loaded, after the first form is drawn, so
// the first date field read « 15 Dec 2026 », the next ones « 15 déc. 2026 ». Payload registers the
// same locale, under the same name, afterwards.
registerLocale('fr', fr)
setDefaultLocale('fr')

/** An administration provider: the French date picker before any form is drawn. */
export function FrenchDatePicker({ children }: { children?: ReactNode }) {
  return <>{children}</>
}
