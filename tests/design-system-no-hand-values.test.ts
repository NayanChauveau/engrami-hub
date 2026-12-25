// The ESLint rule of a site's app against values written by hand in its styles
// (scripts/design-system/no-hand-values.cjs, `design-system/no-hand-values`).
import { createRequire } from 'node:module'
import { describe, it } from 'node:test'
import { RuleTester, type Rule } from 'eslint'

const rule = createRequire(import.meta.url)(
  '../scripts/design-system/no-hand-values.cjs',
) as Rule.RuleModule

// RuleTester declares its own tests: under node:test here.
RuleTester.describe = describe
RuleTester.it = it
RuleTester.itOnly = it.only

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: 'module' } })

tester.run('no-hand-values', rule, {
  valid: [
    'const s = { fontSize: text.body.fontSize, padding: space["space-4"], color: color.ink }',
    'const s = { margin: 0, borderColor: "transparent", minHeight: size["control-lg"] }',
    // Not a measured property: a flex, an opacity, a duration; a width as a share.
    'const s = { flex: 1, opacity: 0.6, width: "100%", zIndex: 2 }',
    'const s = { borderTopWidth: border.hairline, borderRadius: radius.round, width: size.avatar }',
    'const options = { duration: 800 }',
  ],
  invalid: [
    { code: 'const s = { fontSize: 15 }', errors: [{ messageId: 'figure' }] },
    { code: 'const s = { lineHeight: 22, gap: 12 }', errors: 2 },
    { code: 'const s = { marginTop: -4 }', errors: [{ messageId: 'figure' }] },
    { code: 'const s = { "paddingHorizontal": 14 }', errors: [{ messageId: 'figure' }] },
    { code: 'const s = { borderBottomWidth: 1 }', errors: [{ messageId: 'figure' }] },
    { code: 'const s = { borderWidth: 1.5, borderLeftWidth: 2 }', errors: 2 },
    { code: 'const s = { borderRadius: 999 }', errors: [{ messageId: 'figure' }] },
    { code: 'const s = { width: 72, minWidth: 110, maxWidth: 320 }', errors: 3 },
    { code: 'const s = { color: "#111111" }', errors: [{ messageId: 'colour' }] },
    {
      code: 'const s = { backgroundColor: "rgba(17,17,17,0.4)" }',
      errors: [{ messageId: 'colour' }],
    },
  ],
})
