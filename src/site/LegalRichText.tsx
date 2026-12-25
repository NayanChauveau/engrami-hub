import { Fragment, type ReactNode } from 'react'
import { RichText, type JSXConvertersFunction } from '@payloadcms/richtext-lexical/react'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { ObfuscatedEmail } from './ui/ObfuscatedEmail'

const EMAIL = /([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)/g

/**
 * A legal page's body, its email addresses kept out of the server HTML (anti-spam): each one is
 * rendered by ObfuscatedEmail, as "user (at) domain" until the page is hydrated. A mailto: link
 * typed in the admin keeps its text, without the link. Works on whatever the admin wrote, so an
 * edited text is covered too.
 */
export function LegalRichText({ data, atLabel }: { data: unknown; atLabel: string }) {
  const converters: JSXConvertersFunction = ({ defaultConverters }) => {
    const text = defaultConverters.text
    const link = defaultConverters.link
    return {
      ...defaultConverters,
      text: (args) => {
        const pieces: ReactNode[] = []
        let last = 0
        for (const match of args.node.text.matchAll(EMAIL)) {
          const [whole, user = '', domain = ''] = match
          if (match.index > last)
            pieces.push(
              textPiece(args, text, args.node.text.slice(last, match.index), pieces.length),
            )
          pieces.push(
            <ObfuscatedEmail key={pieces.length} user={user} domain={domain} atLabel={atLabel} />,
          )
          last = match.index + whole.length
        }
        if (last === 0) return typeof text === 'function' ? text(args) : text
        if (last < args.node.text.length)
          pieces.push(textPiece(args, text, args.node.text.slice(last), pieces.length))
        return pieces
      },
      link: (args) =>
        /^mailto:/i.test(args.node.fields.url ?? '')
          ? args.nodesToJSX({ nodes: args.node.children })
          : typeof link === 'function'
            ? link(args)
            : link,
    }
  }
  return <RichText data={data as SerializedEditorState} converters={converters} disableContainer />
}

type Converter = ReturnType<JSXConvertersFunction>['text']
type TextArgs = Parameters<Extract<NonNullable<Converter>, (...args: never[]) => unknown>>[0]

function textPiece(args: TextArgs, text: Converter, value: string, key: number) {
  const node = { ...args.node, text: value }
  return (
    <Fragment key={key}>{typeof text === 'function' ? text({ ...args, node }) : value}</Fragment>
  )
}
