'use client'
import { Button } from '@payloadcms/ui'
import { useState } from 'react'
import { VISITOR_SIGN_OUT } from '@/core/admin/admin-guard'

/**
 * Signs the visitor account out, then opens the administration again (its sign-in, now that no
 * visitor session stands in the way). Also works during maintenance, when the site shows no menu.
 */
export function VisitorSignOutButton({
  href,
  label,
  failed,
}: {
  href: string
  label: string
  failed: string
}) {
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <Button
        className="unauthorized__button"
        size="large"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          setError(false)
          void fetch(VISITOR_SIGN_OUT, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })
            .then((response) => {
              if (!response.ok) throw new Error(String(response.status))
              window.location.assign(href)
            })
            .catch(() => {
              setError(true)
              setBusy(false)
            })
        }}
      >
        {label}
      </Button>
      {error && <p role="alert">{failed}</p>}
    </>
  )
}
