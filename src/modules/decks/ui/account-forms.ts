import '@/core/zod'
import { z } from 'zod'
import { parseUserCode } from '../domain/device'
import { validateHandle } from '../domain/handle'

/**
 * The author's handle and the Anki device code: their schemas, shared by the form
 * (react-hook-form's resolver) and the server that receives them (server action, page). An
 * issue's message is a code the form turns into a sentence in the visitor's language.
 */

/** « Choisir mon nom d’auteur »: the domain's handle rule (3 to 30 characters, slug, not reserved). */
export const handleSchema = z.object({
  handle: z.string().superRefine((handle, context) => {
    const valid = validateHandle(handle)
    if (!valid.ok)
      context.addIssue({
        code: 'custom',
        message: valid.error === 'reserved' ? 'reserved_handle' : 'invalid_handle',
      })
  }),
})
export type HandleInput = z.infer<typeof handleSchema>

/** The longest code the authorization page reads (the add-on's `XXXX-XXXX` with some spaces). */
export const MAX_DEVICE_CODE = 40

/** « Autoriser Anki »: the code shown by the add-on, 8 letters and digits, dash and spaces forgiven. */
export const deviceCodeSchema = z.object({
  code: z
    .string()
    .max(MAX_DEVICE_CODE, 'invalid_code')
    .refine((code) => parseUserCode(code) !== null, { message: 'invalid_code' }),
})
export type DeviceCodeInput = z.infer<typeof deviceCodeSchema>
