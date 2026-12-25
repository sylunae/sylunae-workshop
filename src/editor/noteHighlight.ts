import { Mark } from '@tiptap/core'
import { accessibleForeground } from '../shared/theme'

export const defaultHighlightColor = '#ffff00'

export function highlightColor(value: unknown) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : defaultHighlightColor
}

function highlightStyle(color: string) {
  return `background-color: ${color}; color: ${accessibleForeground(color)}`
}

export const NoteHighlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return {
      color: {
        default: defaultHighlightColor,
        parseHTML: element => highlightColor(element.getAttribute('data-color')),
      },
    }
  },
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML({ mark }) {
    const color = highlightColor(mark.attrs.color)
    return ['mark', { 'data-color': color, style: highlightStyle(color) }, 0]
  },
  renderMarkdown(node, helpers) {
    const color = highlightColor(node.attrs?.color)
    return `<mark data-color="${color}" style="${highlightStyle(color)}">${helpers.renderChildren(node)}</mark>`
  },
})
