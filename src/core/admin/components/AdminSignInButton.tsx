'use client'

import { Button } from '@payloadcms/ui'
import { useState } from 'react'
import { signInAsAdministrator } from '@/core/admin/admin-sign-in'

/**
 * « Se connecter comme administrateur » on /admin/unauthorized (see unauthorizedExit): closes the
 * visitor session, then opens the administration's login page, which would otherwise send a
 * signed-in visitor straight back to the unauthorized page.
 */
export function AdminSignInButton({
  signOut,
  href,
  label,
  failed,
}: {
  signOut: string
  href: string
  label: string
  failed: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const signIn = async () => {
    setBusy(true)
    setError(false)
    if (
      await signInAsAdministrator({ signOut, href }, (to) => {
        window.location.assign(to)
      })
    )
      return
    setBusy(false)
    setError(true)
  }
  return (
    <>
      <Button
        className="unauthorized__button"
        size="large"
        disabled={busy}
        onClick={() => void signIn()}
      >
        {label}
      </Button>
      {error ? <p role="alert">{failed}</p> : null}
    </>
  )
}
