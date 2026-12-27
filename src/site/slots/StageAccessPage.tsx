import { Button } from '@/site/ui/primitives/button'
import { TextField } from '@/site/ui/primitives/forms/TextField'
import {
  stageAccessMessage,
  stageAccessTexts,
  type StageAccessPageProps,
} from '@/core/http/stage-access-page'

// The page's logic is src/core/http/stage-access-page.ts; this is the site's look of it.
export {
  stageAccessMessage,
  type StageAccessError,
  type StageAccessPageProps,
} from '@/core/http/stage-access-page'

/**
 * Default of the `@slot/StageAccessPage` slot: the access page of a preproduction stage, drawn with
 * the core's controls. A site draws its own with src/site/slots/StageAccessPage.tsx (same props).
 * A plain form: it works without JavaScript, and the proxy answers it.
 */
export function StageAccessPage({ locale, action, next, error, retry }: StageAccessPageProps) {
  const t = stageAccessTexts[locale]
  const message = stageAccessMessage(t, error, retry ?? null) ?? null
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-8">
      <h1>{t.title}</h1>
      <form method="post" action={action} className="flex flex-col gap-4">
        <input type="hidden" name="suite" value={next} />
        <TextField
          id="stage-access-code"
          name="code"
          label={t.code}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={8}
          required
          {...(message ? { error: message } : {})}
        />
        <Button type="submit" size="lg">
          {t.submit}
        </Button>
      </form>
    </main>
  )
}
