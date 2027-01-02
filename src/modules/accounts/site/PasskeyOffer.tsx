'use client'
import { useEffect, useEffectEvent, type ReactNode } from 'react'
import type { AccountLook } from '@/core/slots/AccountSections'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@/site/ui/primitives/button'
import { accountMessages } from '../messages'
import { usePasskeyOffer } from '../ui/use-passkey-offer'

/**
 * « Se connecter avec Face ID la prochaine fois ? » (CPT-098; Site-Connexion-Passkey-mobile), on
 * « Mon compte » just after a sign-in: shown once per browser, where the device can make a
 * passkey. « Activer » opens the system's sheet; « Pas maintenant » says nothing more; either way
 * the page is there, as without the question. With `children`, the question is a screen of its
 * own and takes the page's place while it shows. The logic is `usePasskeyOffer`'s; this is the
 * kit's look of it.
 */
export function PasskeyOffer({
  locale,
  look,
  children,
}: {
  locale: Locale
  look?: AccountLook | undefined
  /** The page the question replaces while it shows; none, it shows above the page. */
  children?: ReactNode
}) {
  const p = accountMessages[locale].passkeys
  const { offer, busy, check, accept, decline } = usePasskeyOffer(true)
  // Once, on the page's first render in the browser: the device is asked, never the server.
  const ask = useEffectEvent(() => {
    void check()
  })
  useEffect(() => {
    ask()
  }, [])
  if (!offer) return children ?? null
  return (
    <section
      data-slot="passkey-offer"
      aria-labelledby="passkey-offer-title"
      className="flex flex-col gap-3"
    >
      <h2 id="passkey-offer-title">{p.offerTitle(p.way[offer])}</h2>
      <p className="m-0">{offer === 'face' ? p.offerGlance : p.offerGesture}</p>
      <p className={look?.hintClassName ?? 'text-muted-foreground'}>
        {p.offerKey(p.holder[offer])} {p.offerCode}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          data-action="passkey-offer-accept"
          disabled={busy}
          aria-busy={busy ? true : undefined}
          onClick={() => {
            void accept()
          }}
        >
          {p.accept[offer]}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={decline}>
          {p.decline}
        </Button>
      </div>
    </section>
  )
}
