import { InputRule, Node, type MarkdownTokenizer } from '@tiptap/core'
import katex from 'katex'
import 'katex/dist/katex.min.css'

const inlineMath = /(?<![\\$])\$(?![\s$])((?:\\[^\n]|[^\\$\n\x60])+?)(?<!\s)\$(?![$\d])|(?<!\\)\\\(((?:\\(?!\))[^\n]|[^\\\n])+?)\\\)/
const blockMath = /^ {0,3}(?:\$\$(?!\$)([\s\S]+?)(?<!\\)\$\$|\\\[([\s\S]+?)(?<!\\)\\\])[ \t]*(?=\n|$)/m

export function looksLikeNoteMath(text: string) {
  return inlineMath.test(text) || blockMath.test(text.replace(/\r\n?/g, '\n'))
}

function mathToken(name: string, pattern: RegExp, level: 'inline' | 'block'): MarkdownTokenizer {
  const atStart = new RegExp('^(?:' + pattern.source + ')')
  return {
    name,
    level,
    start: (source) => source.search(pattern),
    tokenize(source) {
      const match = atStart.exec(source)
      const latex = (match?.[1] ?? match?.[2])?.trim()
      if (match && latex) return { type: name, raw: match[0], text: latex }
    },
  }
}

function createMathNode(display: boolean) {
  const name = display ? 'blockMath' : 'inlineMath'
  const tag = display ? 'div' : 'span'
  const kind = display ? 'block' : 'inline'
  const delimit = (latex: string) => display ? '$$\n' + latex + '\n$$' : '$' + latex + '$'

  return Node.create({
    name,
    group: kind,
    inline: !display,
    atom: true,
    addAttributes: () => ({
      latex: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-latex') ?? '',
        rendered: false,
      },
    }),
    parseHTML: () => [{ tag: tag + '[data-note-math="' + kind + '"][data-latex]' }],
    renderHTML: ({ node }) => [tag, { 'data-note-math': kind, 'data-latex': node.attrs.latex }, delimit(node.attrs.latex)],
    renderText: ({ node }) => delimit(node.attrs.latex),
    addNodeView: () => ({ node }) => {
      const dom = document.createElement(tag)
      dom.dataset.noteMath = kind
      dom.contentEditable = 'false'
      const latex = typeof node.attrs.latex === 'string' ? node.attrs.latex : ''
      try {
        katex.render(latex, dom, { displayMode: display, throwOnError: false, errorColor: 'currentColor', trust: false, maxSize: 30 })
      } catch {
        dom.classList.add('katex-error')
        dom.textContent = latex
      }
      return { dom }
    },
    addInputRules() {
      const find = display
        ? /^(?:\$\$(?!\$)([^\n]+?)(?<!\\)\$\$|\\\[([^\n]+?)(?<!\\)\\\])$/
        : new RegExp('(?:' + inlineMath.source + ')$')
      return [new InputRule({
        find,
        handler: ({ state, range, match }) => {
          const latex = (match[1] ?? match[2]).trim()
          if (!latex || state.doc.resolve(range.from).marks().some((mark) => mark.type.spec.code)) return null
          state.tr.replaceRangeWith(range.from, range.to, this.type.create({ latex }))
        },
      })]
    },
    markdownTokenizer: mathToken(name, display ? blockMath : inlineMath, kind),
    parseMarkdown: (token, helpers) => helpers.createNode(name, { latex: token.text }),
    renderMarkdown: (node, _helpers, context) => {
      const latex = node.attrs?.latex ?? ''
      if (!display && context.previousNode?.type === name) return '\\(' + latex + '\\)'
      return delimit(latex)
    },
  })
}

export const InlineMath = createMathNode(false)
export const BlockMath = createMathNode(true)
