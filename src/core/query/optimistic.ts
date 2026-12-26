import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * The three steps of an optimistic write (STARTER.md, « Lectures, écritures et formulaires »), to
 * spread in `useMutation`: the screen changes at once (`onMutate`: the reads of `key` are stopped,
 * what they held kept, `change` written), goes back if the server refuses (`onError`), and reads
 * the server again either way (`onSettled`). A form adds its own effects (a message, a step) in
 * its callbacks, calling these first.
 *
 * Optimistic: an idempotent switch, safe to replay and never refused for a business reason
 * (follow / unfollow, like / unlike), going back if the server refuses it (network, session over).
 * Never optimistic: money, sales, file uploads, and creations or deletions that the server may
 * refuse for a business reason (quota, ceiling, block, validation), whose answer decides what
 * follows (an id, a token), or that destroy. The screen then waits for the server and says its
 * reason (a plain `useMutation`).
 */
export function optimistic<Data, Variables>(
  client: QueryClient,
  key: QueryKey,
  change: (current: Data | undefined, variables: Variables) => Data | undefined,
) {
  return {
    onMutate: async (variables: Variables): Promise<{ before: Data | undefined }> => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<Data>(key)
      client.setQueryData<Data>(key, change(before, variables))
      return { before }
    },
    onError: (_failure: unknown, _variables: Variables, context?: { before: Data | undefined }) => {
      client.setQueryData<Data>(key, context?.before)
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  }
}
