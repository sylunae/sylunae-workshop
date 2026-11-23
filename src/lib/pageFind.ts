type TextSpan = { node: Text; start: number; end: number }

const excluded = 'script, style, noscript, svg, textarea, select, .sr-only, [inert], [aria-hidden="true"], [data-page-find-ui], .save-indicator'

export function findPageText(root: HTMLElement, query: string): Range[] {
  if (!query) return []
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escaped.replace(/[ \t\r\n\f]+/g, '[ \\t\\r\\n\\f]+'), 'giu')
  const results: Range[] = []
  const privateMode = document.documentElement.dataset.privateMode === 'on'
  let text = ''
  let spans: TextSpan[] = []

  const flush = () => {
    let first = 0
    let last = 0
    for (const match of text.matchAll(pattern)) {
      const start = match.index
      const end = start + match[0].length
      while (spans[first].end <= start) first++
      last = Math.max(first, last)
      while (spans[last].end < end) last++
      const range = document.createRange()
      range.setStart(spans[first].node, start - spans[first].start)
      range.setEnd(spans[last].node, end - spans[last].start)
      results.push(range)
    }
    text = ''
    spans = []
  }

  const visit = (element: Element) => {
    if (element.matches(excluded)) return
    const style = getComputedStyle(element)
    if (style.display === 'none' || /^(hidden|collapse)$/.test(style.visibility) || style.contentVisibility === 'hidden') return
    const boundary = !/^(inline|ruby|contents)$/.test(style.display)
    if (boundary || element.tagName === 'BR') flush()
    if (privateMode && style.filter.includes('blur(')) {
      flush()
      return
    }
    const closedDetails = element instanceof HTMLDetailsElement && !element.open
    const children = closedDetails ? [element.querySelector(':scope > summary')] : element.childNodes
    for (const child of children) {
      if (child instanceof Element) visit(child)
      else if (child instanceof Text && child.length) {
        spans.push({ node: child, start: text.length, end: text.length + child.length })
        text += child.data
      }
    }
    if (boundary) flush()
  }

  visit(root)
  flush()
  return results
}

type Bounds = { top: number; bottom: number; left: number; right: number }
type Scrollport = { element: HTMLElement; x: boolean; y: boolean }

function scrollports(start: HTMLElement | null): Scrollport[] {
  const parents: Scrollport[] = []
  for (let element = start; element; element = element.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(element)
    const x = /^(auto|scroll|hidden)$/.test(overflowX) && element.scrollWidth > element.clientWidth
    const y = /^(auto|scroll|hidden)$/.test(overflowY) && element.scrollHeight > element.clientHeight
    if (x || y) parents.push({ element, x, y })
  }
  return parents
}

function viewport(bar: HTMLElement): Bounds {
  const { offsetTop = 0, offsetLeft = 0, width = window.innerWidth, height = window.innerHeight } = window.visualViewport ?? {}
  return { top: Math.max(offsetTop, bar.getBoundingClientRect().bottom), bottom: offsetTop + height, left: offsetLeft, right: offsetLeft + width }
}

function matchRect(range: Range) {
  return range.getClientRects()[0] ?? range.getBoundingClientRect()
}

export function nearestPageMatch(matches: Range[], bar: HTMLElement): number {
  const screen = viewport(bar)
  const visibleByParent = new Map<HTMLElement | null, Bounds>()
  let nearest = -1
  let shortest = Infinity
  for (const [index, range] of matches.entries()) {
    const rect = matchRect(range)
    const parent = range.startContainer.parentElement
    let visible = visibleByParent.get(parent)
    if (!visible) {
      visible = { ...screen }
      for (const { element, x, y } of scrollports(parent)) {
        const clip = element.getBoundingClientRect()
        if (y) {
          visible.top = Math.max(visible.top, clip.top)
          visible.bottom = Math.min(visible.bottom, clip.bottom)
        }
        if (x) {
          visible.left = Math.max(visible.left, clip.left)
          visible.right = Math.min(visible.right, clip.right)
        }
      }
      visibleByParent.set(parent, visible)
    }
    const distance = Math.hypot(
      Math.max(0, visible.top - rect.bottom, rect.top - visible.bottom),
      Math.max(0, visible.left - rect.right, rect.left - visible.right),
    )
    if (distance < shortest) {
      nearest = index
      shortest = distance
      if (distance === 0) break
    }
  }
  return nearest
}

export function revealPageMatch(range: Range, bar: HTMLElement) {
  // A paragraph can span several screens, so scroll to the matched text itself.
  const screen = viewport(bar)
  for (const { element, x, y } of scrollports(range.startContainer.parentElement)) {
    const port = element.getBoundingClientRect()
    const rect = matchRect(range)
    const verticallyVisible = port.top < screen.bottom && port.bottom > screen.top
    const horizontallyVisible = port.left < screen.right && port.right > screen.left
    const top = verticallyVisible ? Math.max(port.top, screen.top) : port.top
    const bottom = verticallyVisible ? Math.min(port.bottom, screen.bottom) : port.bottom
    const left = horizontallyVisible ? Math.max(port.left, screen.left) : port.left
    const right = horizontallyVisible ? Math.min(port.right, screen.right) : port.right
    element.scrollBy({
      top: y && (rect.top < top || rect.bottom > bottom) ? rect.top - (top + bottom - rect.height) / 2 : 0,
      left: x && (rect.left < left || rect.right > right) ? rect.left - (left + right - rect.width) / 2 : 0,
      behavior: 'instant',
    })
  }
}
