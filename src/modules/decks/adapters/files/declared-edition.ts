import { JsonScan, scanOrUndefined } from './json-scan'

/**
 * `deck.edition` of a deck.json text, read without building the document: a single forward scan
 * that only decodes the top-level keys, the keys of `deck` and the edition string. The checker
 * reads the file first, and the hub parses it only once the checker has accepted it, so that two
 * copies of a large document are never held at once. `undefined` when the text is not a JSON
 * object, `deck` is not an object, or it has no string `edition` (the last key wins, as in
 * JSON.parse and Python's json).
 */
export function declaredEdition(text: string): string | undefined {
  const scan = new JsonScan(text)
  return scanOrUndefined(() => {
    let edition: string | undefined
    scan.spaces()
    scan.members((key) => {
      if (key !== 'deck') {
        scan.skipValue()
        return
      }
      edition = undefined
      if (scan.peek() !== '{') {
        scan.skipValue()
        return
      }
      scan.members((inner) => {
        if (inner === 'edition' && scan.peek() === '"') edition = scan.readString()
        else {
          if (inner === 'edition') edition = undefined
          scan.skipValue()
        }
      })
    })
    return edition
  })
}
