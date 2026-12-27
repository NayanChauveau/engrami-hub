/** Longest number token `readInteger` parses: far past any safe integer (16 digits). */
const MAX_NUMBER_CHARS = 32

/** A malformed text: the scan stops, and what it looked for is unknown. */
export class Malformed extends Error {}

/**
 * A forward-only reader over a JSON text, to pick a few values out of a large document without
 * building it. Only the strings and numbers it is asked to read are decoded; everything else is
 * skipped. It throws `Malformed` (or `SyntaxError` from `JSON.parse` on a bad string) and the
 * callers turn that into `undefined`.
 */
export class JsonScan {
  private i = 0
  private readonly n: number

  constructor(private readonly text: string) {
    this.n = text.length
  }

  /** The character at the cursor. */
  peek(): string | undefined {
    return this.text[this.i]
  }

  spaces(): void {
    for (;;) {
      const code = this.text.charCodeAt(this.i)
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) this.i++
      else return
    }
  }

  /** Moves past a string starting at the cursor; returns where its closing quote is. */
  private skipString(): number {
    const start = this.i
    this.i++
    while (this.i < this.n) {
      const code = this.text.charCodeAt(this.i)
      if (code === 0x5c) this.i += 2
      else if (code === 0x22) return this.i++
      else this.i++
    }
    throw new Malformed(`unterminated string at ${start}`)
  }

  readString(): string {
    const start = this.i
    const end = this.skipString()
    const value: unknown = JSON.parse(this.text.slice(start, end + 1))
    if (typeof value !== 'string') throw new Malformed('not a string')
    return value
  }

  /**
   * Reads a number at the cursor; `undefined` (cursor moved past it) when it is not an integer.
   * A string, object or array is skipped, never parsed: a hostile `[[],[],…]` of 24 MiB would
   * otherwise be built in memory. A token longer than `MAX_NUMBER_CHARS` is not read either.
   */
  readInteger(): number | undefined {
    const char = this.peek()
    const start = this.i
    this.skipValue()
    if (char === '{' || char === '[' || char === '"') return undefined
    if (this.i - start > MAX_NUMBER_CHARS) return undefined
    const value: unknown = JSON.parse(this.text.slice(start, this.i))
    return typeof value === 'number' && Number.isInteger(value) ? value : undefined
  }

  /** Skips one value of any kind, without building it. */
  skipValue(): void {
    this.spaces()
    const char = this.text[this.i]
    if (char === '"') {
      this.skipString()
      return
    }
    if (char === '{' || char === '[') {
      let depth = 0
      while (this.i < this.n) {
        const c = this.text[this.i]
        if (c === '"') {
          this.skipString()
          continue
        }
        if (c === '{' || c === '[') depth++
        else if (c === '}' || c === ']') {
          depth--
          if (depth === 0) {
            this.i++
            return
          }
        }
        this.i++
      }
      throw new Malformed('unterminated container')
    }
    // A number, true, false or null: up to the next delimiter.
    const start = this.i
    while (this.i < this.n && !',}] \t\n\r'.includes(this.text[this.i] ?? '')) this.i++
    if (this.i === start) throw new Malformed(`no value at ${start}`)
  }

  /** The members of the object at the cursor; `visit` consumes each value. */
  members(visit: (key: string) => void): void {
    if (this.text[this.i] !== '{') throw new Malformed('not an object')
    this.i++
    this.spaces()
    if (this.text[this.i] === '}') {
      this.i++
      return
    }
    for (;;) {
      this.spaces()
      if (this.text[this.i] !== '"') throw new Malformed('no key')
      const key = this.readString()
      this.spaces()
      if (this.text[this.i] !== ':') throw new Malformed('no colon')
      this.i++
      this.spaces()
      visit(key)
      this.spaces()
      if (this.text[this.i] === ',') this.i++
      else if (this.text[this.i] === '}') {
        this.i++
        return
      } else throw new Malformed('no separator')
    }
  }

  /** The elements of the array at the cursor; `visit` consumes each value. */
  elements(visit: () => void): void {
    if (this.text[this.i] !== '[') throw new Malformed('not an array')
    this.i++
    this.spaces()
    if (this.text[this.i] === ']') {
      this.i++
      return
    }
    for (;;) {
      this.spaces()
      visit()
      this.spaces()
      if (this.text[this.i] === ',') this.i++
      else if (this.text[this.i] === ']') {
        this.i++
        return
      } else throw new Malformed('no separator')
    }
  }
}

/** Runs a scan; a malformed text gives `undefined`, anything else is a real error. */
export function scanOrUndefined<T>(run: () => T | undefined): T | undefined {
  try {
    return run()
  } catch (error) {
    if (error instanceof Malformed || error instanceof SyntaxError) return undefined
    throw error
  }
}
