import { BookmarkIcon, LayersIcon, MonitorIcon } from 'lucide-react'
import type { Locale } from '@/core/i18n/locales'
import type { AccountLink } from '@/modules/accounts/extension'
import { deckMessages } from '../messages'
import { authorSpacePath, devicesPath, followsPath } from '../paths'

/** What decks adds to the account navigation, learners' pages first: followed, devices, author space. */
export function deckAccountLinks(locale: Locale): readonly AccountLink[] {
  const t = deckMessages[locale]
  return [
    { href: followsPath(locale), label: t.follows.nav, Icon: BookmarkIcon },
    { href: devicesPath(locale), label: t.devices.nav, Icon: MonitorIcon },
    { href: authorSpacePath(locale), label: t.space.nav, Icon: LayersIcon },
  ]
}
