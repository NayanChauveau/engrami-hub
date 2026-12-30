import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { siteAccountMessages as accountMessages } from '../src/modules/accounts/site/messages'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { deckMessages } from '../src/modules/decks/messages'
import { homeContent } from '../src/site/home-content'
import { messages } from '../src/site/messages'

/** Every string a page can show: message values, and what message functions return. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (typeof value === 'function') {
    const shown: unknown = (value as (...args: unknown[]) => unknown)('x', 'y', 1)
    strings(shown, out)
  } else if (value && typeof value === 'object')
    for (const item of Object.values(value)) strings(item, out)
  return out
}

const sources = { accountMessages, catalogueMessages, deckMessages, homeContent, messages }

void test('copy: the French interface says « extension », never « plugin »', () => {
  const fr = Object.values(sources).flatMap((source) => strings(Reflect.get(source, 'fr')))
  const guide = readdirSync('content/guide/fr').map((file) =>
    readFileSync(join('content/guide/fr', file), 'utf8'),
  )
  for (const text of [...fr, ...guide]) assert.doesNotMatch(text, /\bplugins?\b/i, text)
})

void test('copy: no internal word « hub » in the interface (fr and en)', () => {
  for (const [name, source] of Object.entries(sources))
    for (const locale of ['fr', 'en'])
      for (const text of strings(Reflect.get(source, locale)))
        // Names keep theirs: the publish workflow's variable and the hub's repository.
        assert.doesNotMatch(
          text.replace(/\w+_HUB_URL/g, '').replace(/[\w.-]+-hub\b/g, ''),
          /\bhub\b/i,
          `${name}.${locale}: ${text}`,
        )
})

void test('copy: no internal word « hub » in the guide (fr and en)', () => {
  for (const locale of ['fr', 'en'])
    for (const file of readdirSync(join('content/guide', locale))) {
      const text = readFileSync(join('content/guide', locale, file), 'utf8')
        // Names keep theirs: command options and placeholders, the Action's input, variables,
        // repositories, step names.
        .replace(/--hub\b|<hub>|\bhub-url\b|\w+_HUB_URL|[\w.-]+-hub\b|Engrami hub/g, '')
      for (const line of text.split('\n'))
        assert.doesNotMatch(line, /\bhub\b/i, `${locale}/${file}: ${line}`)
    }
})
