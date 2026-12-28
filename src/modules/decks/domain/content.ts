/**
 * What a version gives its subscribers, as one canonical text: two versions of an edition with the
 * same text are the same update, whatever their `deck.version`. The publish use case keeps its
 * sha256 (`contentSha256`) and answers `unchanged` to a version whose text equals the latest one's.
 *
 * Left out, because they change with every build or with the tooling and never reach a subscriber:
 * - `deck.version`, stamped by CI from the commit (a README-only commit gets a new one);
 * - `deck.generator`, the compiler that wrote the file (`engrami 0.6.0`).
 *
 * Everything else counts: the other `deck` keys (name, description, icon, languages, licence,
 * homepage, study options, Anki attachments), the notetypes, the notes and `media[]`, plus each
 * media file of the edition by path and sha256. Object keys are sorted, so that the key order of
 * a compiler changes nothing; arrays keep their order.
 */
export const IGNORED_DECK_KEYS: readonly string[] = ['version', 'generator']

/** `deck.json` without the ignored keys, and the media files by path and sha256. */
export function contentText(
  deckJson: unknown,
  files: Readonly<Record<string, { sha256: string }>>,
): string {
  const media = Object.keys(files)
    .filter((path) => path !== 'deck.json')
    .sort()
    .map((path) => [path, files[path]?.sha256 ?? ''])
  return canonical({ deckJson: withoutIgnored(deckJson), media })
}

function withoutIgnored(json: unknown): unknown {
  if (!isRecord(json) || !isRecord(json['deck'])) return json
  const deck = Object.fromEntries(
    Object.entries(json['deck']).filter(([key]) => !IGNORED_DECK_KEYS.includes(key)),
  )
  return { ...json, deck }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** JSON with every object's keys sorted (code-point order), arrays as they are. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  // Parsed JSON holds no `undefined`, function or symbol: each value has a JSON text.
  return JSON.stringify(value)
}
