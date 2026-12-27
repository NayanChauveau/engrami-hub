import { JsonScan, scanOrUndefined } from './json-scan'

/** One entry of `media[]` in a deck.json. */
export interface DeclaredMedia {
  filename: string
  sha256: string
  size: number
}

/**
 * `media[]` of a deck.json text, read without building the document: a single forward scan that
 * decodes only the top-level key `media` and the three keys of its entries, and skips every other
 * value. `undefined` when the text is malformed, `media` is not a list, or an entry lacks a string
 * `filename`, a string `sha256` or an integer `size`: the checker then reports the real error.
 * The last `media` key wins, as in JSON.parse.
 */
export function declaredMedia(text: string): DeclaredMedia[] | undefined {
  const scan = new JsonScan(text)
  return scanOrUndefined(() => {
    let media: DeclaredMedia[] | undefined
    scan.spaces()
    scan.members((key) => {
      if (key !== 'media') {
        scan.skipValue()
        return
      }
      media = undefined
      if (scan.peek() !== '[') {
        scan.skipValue()
        return
      }
      const entries: DeclaredMedia[] = []
      const state = { complete: true }
      scan.elements(() => {
        if (scan.peek() !== '{') {
          scan.skipValue()
          state.complete = false
          return
        }
        let filename: string | undefined
        let sha256: string | undefined
        let size: number | undefined
        scan.members((inner) => {
          // A repeated key replaces the earlier value, even by a wrong type.
          if (inner === 'filename') {
            filename = scan.peek() === '"' ? scan.readString() : (scan.skipValue(), undefined)
          } else if (inner === 'sha256') {
            sha256 = scan.peek() === '"' ? scan.readString() : (scan.skipValue(), undefined)
          } else if (inner === 'size') {
            size = scan.readInteger()
          } else scan.skipValue()
        })
        if (filename === undefined || sha256 === undefined || size === undefined)
          state.complete = false
        else entries.push({ filename, sha256, size })
      })
      if (state.complete) media = entries
    })
    return media
  })
}
