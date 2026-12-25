// No design value written by hand in a React Native style: a colour, a font size, a line height,
// a letter spacing, a height, a width, a spacing, a rule's thickness or a radius comes from the
// design system's tokens, never as a figure or a hexadecimal (DESIGN_SYSTEM.md, « Les outils du
// design system »). 0 and 'transparent' are not design values. The kit's rule for a site's app,
// under the plugin name `design-system` (`design-system/no-hand-values`): the app's ESLint
// configuration loads it from here, and decides where it warns and where it fails.

/** Properties whose figure must come from a token. */
const measured = new Set([
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'height',
  'minHeight',
  'maxHeight',
  'gap',
  'rowGap',
  'columnGap',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'marginHorizontal',
  'marginVertical',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paddingHorizontal',
  'paddingVertical',
  'width',
  'minWidth',
  'maxWidth',
  'borderWidth',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStartWidth',
  'borderEndWidth',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
])
const isColorProperty = (name) => name === 'color' || /Color$/.test(name)
const isColorLiteral = (value) => /^(#|rgba?\(|hsla?\()/i.test(value.trim())

function keyName(property) {
  if (property.computed) return null
  if (property.key.type === 'Identifier') return property.key.name
  if (property.key.type === 'Literal') return String(property.key.value)
  return null
}

/** A plain figure, a negative one included (-4). */
function figure(node) {
  if (node.type === 'Literal' && typeof node.value === 'number') return node.value
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal')
    return typeof node.argument.value === 'number' ? -node.argument.value : null
  return null
}

module.exports = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Styles take their values from the design system tokens' },
    messages: {
      figure:
        '{{name}}: {{value}} written by hand, take a token (text, size, space, border, radius).',
      colour: '{{name}}: {{value}} written by hand, take a token (color).',
    },
    schema: [],
  },
  create(context) {
    return {
      Property(node) {
        const name = keyName(node)
        if (name === null) return
        const value = figure(node.value)
        if (value !== null && value !== 0 && measured.has(name))
          context.report({ node: node.value, messageId: 'figure', data: { name, value } })
        if (
          isColorProperty(name) &&
          node.value.type === 'Literal' &&
          typeof node.value.value === 'string' &&
          isColorLiteral(node.value.value)
        )
          context.report({
            node: node.value,
            messageId: 'colour',
            data: { name, value: node.value.value },
          })
      },
    }
  },
}
